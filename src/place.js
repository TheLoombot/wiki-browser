// Human wording for where a page is. Pure functions (no network); wiki.js supplies the data.

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const rad = (deg) => (deg * Math.PI) / 180;

// Initial bearing in degrees (0 = north, clockwise) from point a to point b.
export function bearing(a, b) {
  const dLon = rad(b.lon - a.lon);
  const y = Math.sin(dLon) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export const compassWord = (degrees) => COMPASS[Math.round(degrees / 45) % 8];

// "6.52° N, 3.38° E". Precision follows how big the place is (dim: its size in metres, from
// the page's coordinate template): a country to 1 decimal, a building to 4.
export function formatDegrees(lat, lon, dim) {
  const places = !dim ? 3 : dim >= 50000 ? 1 : dim >= 5000 ? 2 : dim >= 500 ? 3 : 4;
  const part = (value, plus, minus) => `${Math.abs(value).toFixed(places)}° ${value >= 0 ? plus : minus}`;
  return `${part(lat, 'N', 'S')}, ${part(lon, 'E', 'W')}`;
}

// "about 4 km south-west of Ibadan". The page is at `place`; `near` is the known place
// ({ title, lat, lon, dist } with dist in metres). Direction is from the known place to the page.
export function describeRelative(place, near) {
  if (near.dist < 1000) return `less than 1 km from ${near.title}`;
  const km = near.dist / 1000;
  const shown = km < 10 && km % 1 >= 0.3 && km % 1 <= 0.7 ? km.toFixed(1) : String(Math.round(km));
  const direction = compassWord(bearing(near, place));
  return `about ${shown} km ${direction} of ${near.title}`;
}

// "Lagos State, Nigeria", leaving out parts that are missing or repeat each other.
export function describeRegion({ region, country }) {
  const parts = [region, country].filter(Boolean);
  return parts.filter((p, i) => parts.indexOf(p) === i).join(', ');
}

// Distance in a list: "850 m", "4.2 km", "31 km".
export function shortDistance(metres) {
  if (metres < 1000) return `${Math.round(metres / 10) * 10} m`;
  const km = metres / 1000;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}

const WORLDS = { moon: 'the Moon', mars: 'Mars', mercury: 'Mercury', venus: 'Venus', ceres: 'Ceres', io: 'Io', europa: 'Europa', ganymede: 'Ganymede', callisto: 'Callisto', titan: 'Titan', pluto: 'Pluto', mimas: 'Mimas', enceladus: 'Enceladus', triton: 'Triton' };

// Which world the coordinates are on, or null for Earth.
export function otherWorld(globe) {
  if (!globe || globe === 'earth') return null;
  return WORLDS[globe] ?? globe.charAt(0).toUpperCase() + globe.slice(1);
}
