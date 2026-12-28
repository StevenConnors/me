import { voiceResponse, type Signal, type VoiceState } from '@/lib/poker/voice';

type Link = {
  pc: RTCPeerConnection;
  generation: number;
  local?: Signal;
};

export type Listener = {id: string; name: string; stream: MediaStream};
export type CallStatus = {listeners: Listener[]; connecting: boolean};

// Exchange one complete SDP per direction so retries need no candidate queue.
async function describePeer(link: Link, changed: () => void) {
  const {pc} = link;
  await pc.setLocalDescription();
  if (pc.iceGatheringState !== 'complete') {
    await new Promise<void>(resolve => {
      const done = () => {
        clearTimeout(timer);
        pc.onicegatheringstatechange = null;
        resolve();
      };
      // A TURN candidate may be the only viable path. Wait for the browser to
      // finish gathering when a relay is configured, even on slow networks.
      const relay = pc.getConfiguration().iceServers?.some(server => server.credential);
      const timer = relay ? undefined : setTimeout(done, 3000);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') done();
      };
    });
  }
  const description = pc.localDescription;
  if (description && (description.type === 'offer' || description.type === 'answer')) {
    link.local = {type: description.type, sdp: description.sdp, generation:link.generation};
    changed();
  }
}

export function startCall(id: string, stream: MediaStream, update: (status: CallStatus) => void,
  ended: (message: string) => void) {
  const endpoint = '/api/poker/voice';
  const headers = {'Content-Type': 'application/json'};
  const links = new Map<string, Link>();
  const listeners = new Map<string, Listener>();
  const iceServers: RTCIceServer[] = [{urls: 'stun:stun.l.google.com:19302'}];
  const session = crypto.randomUUID();
  let stopped = false;
  let joining = true;
  let dirty = false;
  let timer: number;
  let offline = false;
  let lastContact = Date.now();

  function report() {
    if (stopped) return;
    const connecting = offline || joining || Array.from(links.values()).some(link => link.pc.connectionState !== 'connected');
    update({listeners: Array.from(listeners.values()), connecting});
  }

  function drop(key: string) {
    links.get(key)?.pc.close();
    links.delete(key);
    listeners.delete(key);
    dirty = true;
  }

  function stop(message = '') {
    if (stopped) return;
    stopped = true;
    window.clearTimeout(timer);
    window.removeEventListener('pagehide', leave);
    stream.getTracks().forEach(track => track.stop());
    links.forEach((_, key) => drop(key));
    void fetch(endpoint, {method:'POST', headers, keepalive:true,
      body:JSON.stringify({kind:'leave', id, session})}).catch(() => {});
    ended(message);
  }
  function leave() { stop(); }

  function connect(other: VoiceState['peers'][number], offer: boolean, generation: number) {
    const pc = new RTCPeerConnection({iceServers});
    const link: Link = {pc, generation};
    links.set(other.id, link);
    pc.addTrack(stream.getAudioTracks()[0], stream);
    pc.ontrack = event => {
      if (links.get(other.id) !== link || event.track.kind !== 'audio') return;
      listeners.set(other.id, {id: other.id, name: other.name, stream: new MediaStream([event.track])});
      report();
    };
    pc.onconnectionstatechange = report;
    if (offer) void describePeer(link, changed).catch(() => pc.close());
    else if (generation > 0) {
      link.local = {type:'restart', sdp:'', generation};
      changed();
    }
    return link;
  }
  function changed() { dirty = true; }

  async function reconcile(state: VoiceState) {
    if (state.relay) iceServers[1] = state.relay;
    links.forEach((_, key) => {
      if (!state.peers.some(peer => peer.id === key)) drop(key);
    });
    for (const peer of state.peers) {
      if (stopped) return;
      const offer = state.me < peer.id;
      // Both ends advance the same pair's generation, even on simultaneous retries.
      const previous = links.get(peer.id);
      const failed = previous?.pc.connectionState === 'failed' || previous?.pc.connectionState === 'closed';
      const remote = peer.description;
      const generation = Math.max((previous?.generation ?? 0) + Number(failed), remote?.generation ?? 0);
      if (previous && generation > previous.generation) drop(peer.id);
      // Reserve space for the next retry so one peer cannot invalidate the whole sync.
      if (generation >= Number.MAX_SAFE_INTEGER) continue;
      const link = links.get(peer.id) ?? connect(peer, offer, generation);
      const {pc} = link;
      if (!remote || remote.generation !== generation || pc.remoteDescription) continue;
      if (remote.type !== (offer ? 'answer' : 'offer')) continue;
      try {
        await pc.setRemoteDescription({type:remote.type, sdp:remote.sdp});
        if (!offer) void describePeer(link, changed).catch(() => pc.close());
      } catch {
        pc.close();
      }
    }
  }

  async function poll() {
    const signals = Array.from(links).flatMap(([to, link]) => link.local ? [{to, description:link.local}] : []);
    const received = Array.from(links).flatMap(([from, link]) =>
      link.pc.remoteDescription ? [{from, generation:link.generation}] : []);
    const command = joining ? {kind:'join'} : {kind:'sync', received, signals: dirty ? signals : undefined};
    dirty = false;
    try {
      const response = await fetch(endpoint, {method:'POST', headers, signal:AbortSignal.timeout(5000),
        body: JSON.stringify({...command, id, session})});
      if (stopped) return;
      if (response.status === 403 || response.status === 409) return stop('Voice session ended. Tap Voice to rejoin.');
      if (!response.ok) throw new Error('Voice unavailable');
      const state = voiceResponse.parse(await response.json());
      if (stopped) return;
      offline = false;
      lastContact = Date.now();
      joining = false;
      await reconcile(state);
    } catch {
      if (Date.now() - lastContact >= 15000) return stop('Lost voice connection. Tap Voice to rejoin.');
      dirty = true;
      offline = true;
    }
    if (stopped) return;
    report();
    timer = window.setTimeout(poll, dirty || listeners.size < links.size ? 450 : 1400);
  }
  window.addEventListener('pagehide', leave);
  stream.getAudioTracks()[0].onended = () => stop('Microphone stopped. Tap Voice to rejoin.');
  void poll();
  return leave;
}
