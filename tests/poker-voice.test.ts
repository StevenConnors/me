import { expect, it, vi } from 'vitest';
import { startCall } from '@/app/poker/call';

it('keeps a peer at the generation limit out of subsequent sync requests', async () => {
  vi.useFakeTimers();
  const calls: string[] = [];
  const badPeer = 'b'.repeat(64);
  const healthyPeer = 'c'.repeat(64);
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    calls.push(String(init.body));
    const description = {type:'restart', generation:Number.MAX_SAFE_INTEGER, sdp:''};
    return Response.json({me:'a'.repeat(64), peers:[
      {id:badPeer, name:'B', description}, {id:healthyPeer, name:'C'},
    ]});
  });
  vi.stubGlobal('RTCPeerConnection', class {
    iceGatheringState = 'complete';
    localDescription = {type:'offer', sdp:'host'};
    addTrack() {}
    close() {}
    async setLocalDescription() {}
  });
  vi.stubGlobal('MediaStream', class {
    getAudioTracks() { return [{}]; }
    getTracks() { return []; }
  });
  const leave = startCall('a'.repeat(24), new MediaStream(), vi.fn(), vi.fn());
  try {
    await vi.advanceTimersByTimeAsync(2000);
    expect(calls.join('')).toContain(healthyPeer);
    expect(calls.join('')).not.toContain(badPeer);
  } finally {
    leave();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it('includes a relay candidate that arrives four seconds after gathering starts', async () => {
  vi.useFakeTimers();
  const calls: string[] = [];
  const peer = 'b'.repeat(64);
  const relay = {urls:'turn:relay.example', username:'fixture', credential:'fixture'};
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    calls.push(String(init.body));
    return Response.json({me:'a'.repeat(64), peers:[{id:peer, name:'Ken'}], relay});
  });
  vi.stubGlobal('RTCPeerConnection', class {
    iceGatheringState = 'gathering';
    localDescription = {type:'offer', sdp:'host'};
    onicegatheringstatechange?: () => void;
    addTrack() {}
    close() {}
    getConfiguration() { return {iceServers:[relay]}; }
    async setLocalDescription() {
      setTimeout(() => {
        this.localDescription.sdp += ' late-relay';
        this.iceGatheringState = 'complete';
        this.onicegatheringstatechange?.();
      }, 4000);
    }
  });
  vi.stubGlobal('MediaStream', class {
    getAudioTracks() { return [{}]; }
    getTracks() { return []; }
  });
  const stream = new MediaStream();
  const leave = startCall('a'.repeat(24), stream, vi.fn(), vi.fn());
  try {
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls.find(body => body.includes('"offer"'))).toContain('late-relay');
  } finally {
    leave();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
