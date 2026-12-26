import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { icons } from '@iconify-json/circle-flags';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';

import { loadPassport } from '../passport';

export const dynamic = 'force-static';

const blue = '#184891';
const ink = '#142339';
const mono = 'IBM Plex Mono';
const planeColors = ['#978acf', '#67acbd', '#88c3b9', '#e2aba3'];
const plane = 'M0 -24 Q4 -24 4 -12 L4 -6 22 6 22 10 4 4 3 16 10 21 10 24 0 21 -10 24 -10 21 -3 16 -4 4 -22 10 -22 6 -4 -6 -4 -12 Q-4 -24 0 -24Z';

function flags(countries: string[]) {
  const gap = Math.min(58, 940 / countries.length);
  return countries.map((country, i) => {
    const flag = icons.icons[country.toLowerCase()];
    if (!flag) return '';
    const x = 540 + (i - (countries.length - 1) / 2) * gap;
    return `<g transform="translate(${x} 582) scale(${gap / 640}) translate(-256 -256)">
      <circle r="272" cx="256" cy="256" fill="white"/>${flag.body}
    </g>`;
  }).join('');
}

function stat(x: number, y: number, label: string, value: string | number, size: number) {
  return `<g transform="translate(${x} ${y})">
    <text fill="${blue}" font-size="39" letter-spacing="2">${label}</text>
    <text fill="${ink}" font-size="${size}" y="${size + 12}">${value}</text>
  </g>`;
}

async function renderPassport(passport: NonNullable<Awaited<ReturnType<typeof loadPassport>>>) {
  const { map, stats, miles, countries, time, coverage, lastDate } = passport;
  const world = await readFile(join(process.cwd(), 'public/travel/maps/countries.svg'), 'utf8');
  // Leave the Antarctic band clear for the row of flags.
  const land = world.slice(world.indexOf('<g id="map-base">'), world.lastIndexOf('</svg>'))
    .replace(/<path id="AQ"[^>]*\/>/, '');
  const { routes, airports } = map;
  const codes = airports.map(airport => airport.iata).join('  ');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1080" height="1350"
      font-family="Barlow Condensed" font-weight="700" fill="${ink}">
    <defs>
      ${land}
      <linearGradient id="paper" x2="0" y2="1">
        <stop stop-color="#eef6f3"/><stop offset=".52" stop-color="#fcf9ef"/><stop offset="1" stop-color="#faf5e9"/>
      </linearGradient>
      <linearGradient id="foil" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="360" y2="140">
        <stop stop-color="#ce8da2"/><stop offset=".43" stop-color="#9986c1"/>
        <stop offset=".73" stop-color="#639aca"/><stop offset="1" stop-color="#5eafab"/>
      </linearGradient>
      <pattern id="hatch" width="1.65" height="1.65" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
        <path d="M0 0V1.65" stroke="white" stroke-width="1.3"/>
      </pattern>
      <pattern id="waves" width="168" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(-8)">
        <path d="M0 6 Q42 -4 84 6 T168 6" stroke="#78a7a5" stroke-width="1.2" fill="none"/>
      </pattern>
      <pattern id="codes" width="${codes.length * 13.2}" height="31" patternUnits="userSpaceOnUse" patternTransform="rotate(-32)">
        <text y="24" font-family="${mono}" font-size="22" xml:space="preserve">${codes}</text>
      </pattern>
    </defs>
    <rect width="1080" height="1350" fill="url(#paper)"/>
    <rect width="1080" height="644" fill="url(#waves)" opacity=".16"/>
    <rect width="1080" height="706" y="644" fill="url(#codes)" opacity=".036"/>
    <g transform="scale(3)" opacity=".8">
      ${Array.from({ length: 18 }, (_, i) => {
        const color = planeColors[Math.floor(i / 3) % planeColors.length];
        return `<path transform="translate(${10 + i * 20} 19) rotate(90) scale(.21)" d="${plane}" fill="${color}"/>`;
      }).join('')}
    </g>
    <g transform="translate(0 92) scale(3)">
      <use xlink:href="#map-base" fill="url(#foil)" stroke="#f4f6ef" stroke-width=".32" opacity=".52"/>
      <use xlink:href="#map-base" fill="url(#hatch)" opacity=".86"/>
      <g fill="none" stroke="#ed722b" stroke-width="1.2" stroke-linecap="round">
        ${routes.map(route => `<path d="${route.paths.join(' ')}"/>`).join('')}
      </g>
      ${airports.map(({ x, y }) => `<circle cx="${x}" cy="${y}" r="2.15" fill="#f85947" stroke="#a72025" stroke-width=".65"/>`).join('')}
    </g>
    ${flags(countries)}
    <path d="M0 644H1080" stroke="#aebcc4" stroke-width="2" stroke-dasharray="8 8"/>
    <text x="54" y="747" font-size="78" fill="${blue}">2026 FLIGHT PASSPORT</text>
    <text x="58" y="800" font-family="${mono}" font-size="30" letter-spacing="2" fill="#586577">YUJI TANAKA  /  ${countries.length} ${countries.length === 1 ? 'COUNTRY' : 'COUNTRIES'}</text>
    <g transform="translate(944 752) rotate(-15)" fill="#368d88" stroke="#368d88" opacity=".88">
      <circle r="77" stroke-width="4" fill="none"/><circle r="69" stroke-width="1.5" fill="none"/>
      <path d="${plane}" transform="translate(0 -15) scale(1.35)" stroke="none"/>
      <path d="M-50 19H50 M-52 -4H-20 M20 -4H52 M-46 5H-20 M20 5H46" stroke-width="3"/>
      <text y="48" text-anchor="middle" font-size="30" letter-spacing="3" stroke="none">2026</text>
    </g>
    ${stat(55, 900, 'FLIGHTS', stats.totalFlights, 102)}
    ${stat(463, 900, 'DISTANCE', miles + ' mi', 102)}
    ${stat(55, 1090, 'FLIGHT TIME', time, 72)}
    ${stat(463, 1090, 'AIRPORTS', stats.uniqueAirports, 72)}
    ${stat(805, 1090, 'AIRLINES', stats.uniqueAirlines, 72)}
    <text x="57" y="1211" font-size="28" fill="#586577" font-family="${mono}">${coverage}</text>
    <g font-family="${mono}" font-size="31" letter-spacing="1">
      <text x="55" y="1268">P&lt;2026&lt;&lt;TANAKA&lt;&lt;YUJI${'&lt;'.repeat(22)}FLIGHTS</text>
      <text x="55" y="1307">LAST${lastDate?.replace(/-/g, '')}${'&lt;'.repeat(23)}YUJITANAKA.COM</text>
    </g>
  </svg>`;
  const image = new Resvg(svg, {
    font: {
      loadSystemFonts: false,
      fontFiles: [
        join(process.cwd(), 'node_modules/@expo-google-fonts/barlow-condensed/700Bold/BarlowCondensed_700Bold.ttf'),
        join(process.cwd(), 'node_modules/@expo-google-fonts/ibm-plex-mono/500Medium/IBMPlexMono_500Medium.ttf'),
      ],
    },
  }).render();
  const raw = { width: image.width, height: image.height, channels: 4 } as const;
  return sharp(image.pixels, { raw }).png({ palette: true, dither: 0 }).toBuffer();
}

export async function GET() {
  const passport = await loadPassport();
  if (!passport) return new Response(null, { status: 404 });

  const png = await renderPassport(passport);
  return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
}
