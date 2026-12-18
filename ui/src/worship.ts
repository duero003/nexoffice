// The universal worship room in the rear wing: one room whose whole
// identity — label, furniture, panel, 360 interior — follows the owner's
// choice in the settings. Symbols are never mixed: each choice is drawn
// clean, on its own, and the quiet room carries no religious symbol at
// all. Nobody is marched in there either; employees only ever visit of
// their own accord, and the robot never prays.
//
// The masjid keeps real prayer times. They are computed astronomically
// on the device (the sun's declination and equation of time for the
// chosen city's coordinates), with the angles Indonesia's Kemenag uses:
// Subuh 20 degrees, Isya 18 degrees, Ashar at one shadow length, plus
// two minutes of ihtiyath. A city-centre computation can still sit a
// few minutes from the official local schedule, and the panel says so
// instead of pretending to be it.

export type WorshipKind = "masjid" | "gereja" | "klenteng" | "pura" | "vihara" | "tenang";

export interface WorshipInfo {
  kind: WorshipKind;
  /** Room name, for panels, chips and the HUD. */
  name: string;
  /** The little sign over the room in the diorama. */
  sign: string;
  desc: string;
  /** What an employee who chose to come here is doing. */
  activity: string;
  status: Array<{ label: string; value: string }>;
}

export const WORSHIP: Record<WorshipKind, WorshipInfo> = {
  masjid: {
    kind: "masjid",
    name: "Masjid",
    sign: "MASJID",
    desc: "Sajadah berbaris dan mihrab, tempat wudunya di lorong luar biar karpetnya tetap kering. Jadwal sholatnya mengikuti jam asli.",
    activity: "Sholat di masjid",
    status: [
      { label: "Tempat wudu", value: "Di luar, siap" },
      { label: "Sajadah", value: "Berbaris rapi" },
      { label: "Suasana", value: "Tenang" },
    ],
  },
  gereja: {
    kind: "gereja",
    name: "Gereja",
    sign: "GEREJA",
    desc: "Bangku panjang, altar, dan jendela kaca warna yang kena cahaya jam berapa pun.",
    activity: "Berdoa di gereja",
    status: [
      { label: "Altar", value: "Siap" },
      { label: "Kaca warna", value: "Bersih" },
      { label: "Suasana", value: "Tenang" },
    ],
  },
  klenteng: {
    kind: "klenteng",
    name: "Klenteng",
    sign: "KLENTENG",
    desc: "Altar merah-emas, lampion, dan tempat dupa di sayap belakang kantor.",
    activity: "Berdoa di klenteng",
    status: [
      { label: "Lampion", value: "Menyala" },
      { label: "Dupa", value: "Siap" },
      { label: "Suasana", value: "Tenang" },
    ],
  },
  pura: {
    kind: "pura",
    name: "Pura",
    sign: "PURA",
    desc: "Pelinggih beratap ijuk, umbul-umbul, dan halaman batu yang adem.",
    activity: "Sembahyang di pura",
    status: [
      { label: "Pelinggih", value: "Terawat" },
      { label: "Umbul-umbul", value: "Terpasang" },
      { label: "Suasana", value: "Tenang" },
    ],
  },
  vihara: {
    kind: "vihara",
    name: "Vihara",
    sign: "VIHARA",
    desc: "Patung Buddha, bantal meditasi, dan lonceng kecil yang jarang dibunyikan keras-keras.",
    activity: "Meditasi di vihara",
    status: [
      { label: "Bantal meditasi", value: "Tertata" },
      { label: "Lonceng", value: "Siap" },
      { label: "Suasana", value: "Hening" },
    ],
  },
  tenang: {
    kind: "tenang",
    name: "Ruang tenang",
    sign: "RUANG TENANG",
    desc: "Ruangan tanpa simbol apa pun: bangku kayu, tanaman, dan cahaya lembut buat istirahat.",
    activity: "Istirahat di ruang tenang",
    status: [
      { label: "Cahaya", value: "Lembut" },
      { label: "Tanaman", value: "Disiram" },
      { label: "Suasana", value: "Hening" },
    ],
  },
};

export const WORSHIP_CHOICES: Array<{ id: WorshipKind; label: string }> = [
  { id: "masjid", label: "Masjid" },
  { id: "gereja", label: "Gereja" },
  { id: "klenteng", label: "Klenteng" },
  { id: "pura", label: "Pura" },
  { id: "vihara", label: "Vihara" },
  { id: "tenang", label: "Ruang tenang" },
];

export type PrayerCityId =
  | "jakarta" | "bandung" | "semarang" | "yogyakarta" | "surabaya"
  | "medan" | "denpasar" | "makassar" | "balikpapan" | "jayapura";

/** Cities the masjid's clock can follow; coordinates are the city centres. */
export interface PrayerCity {
  id: PrayerCityId;
  name: string;
  lat: number;
  lon: number;
  /** Hours ahead of UTC: WIB 7, WITA 8, WIT 9. */
  tz: number;
  zone: string;
}

export const PRAYER_CITIES: PrayerCity[] = [
  { id: "jakarta", name: "Jakarta", lat: -6.17147, lon: 106.82649, tz: 7, zone: "WIB" },
  { id: "bandung", name: "Bandung", lat: -6.91266, lon: 107.60791, tz: 7, zone: "WIB" },
  { id: "semarang", name: "Semarang", lat: -6.98615, lon: 110.36864, tz: 7, zone: "WIB" },
  { id: "yogyakarta", name: "Yogyakarta", lat: -7.80178, lon: 110.3799, tz: 7, zone: "WIB" },
  { id: "surabaya", name: "Surabaya", lat: -7.26419, lon: 112.73615, tz: 7, zone: "WIB" },
  { id: "medan", name: "Medan", lat: 3.5921, lon: 98.67692, tz: 7, zone: "WIB" },
  { id: "denpasar", name: "Denpasar", lat: -8.67324, lon: 115.20338, tz: 8, zone: "WITA" },
  { id: "makassar", name: "Makassar", lat: -5.1465, lon: 119.42293, tz: 8, zone: "WITA" },
  { id: "balikpapan", name: "Balikpapan", lat: -1.15599, lon: 116.87863, tz: 8, zone: "WITA" },
  { id: "jayapura", name: "Jayapura", lat: -2.56147, lon: 140.71111, tz: 9, zone: "WIT" },
];

export const prayerCity = (id: string): PrayerCity =>
  PRAYER_CITIES.find((c) => c.id === id) ?? (PRAYER_CITIES[0] as PrayerCity);

export interface PrayerTime {
  name: string;
  /** Minutes after midnight, in the city's own time. */
  minutes: number;
}

const DTR = Math.PI / 180;
const sin = (d: number) => Math.sin(d * DTR);
const cos = (d: number) => Math.cos(d * DTR);
const tan = (d: number) => Math.tan(d * DTR);
const asin = (x: number) => Math.asin(x) / DTR;
const acos = (x: number) => Math.acos(Math.min(1, Math.max(-1, x))) / DTR;
const atan = (x: number) => Math.atan(x) / DTR;
const atan2 = (y: number, x: number) => Math.atan2(y, x) / DTR;
const fix = (a: number, b: number) => ((a % b) + b) % b;

/** The sun's declination and the equation of time at a Julian date. */
function sunPosition(jd: number): { declination: number; equation: number } {
  const d = jd - 2451545.0;
  const g = fix(357.529 + 0.98560028 * d, 360);
  const q = fix(280.459 + 0.98564736 * d, 360);
  const l = fix(q + 1.915 * sin(g) + 0.02 * sin(2 * g), 360);
  const e = 23.439 - 0.00000036 * d;
  const ra = atan2(cos(e) * sin(l), cos(l)) / 15;
  return { declination: asin(sin(e) * sin(l)), equation: q / 15 - fix(ra, 24) };
}

/**
 * One day's five prayer times for a city, from the sun itself. `date`
 * is read as a plain calendar day (its UTC fields), so the caller
 * decides which day in the city it means.
 */
export function prayerTimes(city: PrayerCity, year: number, month: number, day: number): PrayerTime[] {
  const jd =
    Date.UTC(year, month - 1, day) / 86400000 + 2440587.5 - city.lon / (15 * 24);
  const midDay = (time: number) => fix(12 - sunPosition(jd + time).equation, 24);
  const sunAngle = (angle: number, time: number, before: boolean) => {
    const decl = sunPosition(jd + time).declination;
    const noon = midDay(time);
    const t =
      acos((-sin(angle) - sin(decl) * sin(city.lat)) / (cos(decl) * cos(city.lat))) / 15;
    return before ? noon - t : noon + t;
  };
  const asr = (time: number) => {
    const decl = sunPosition(jd + time).declination;
    const altitude = atan(1 / (1 + tan(Math.abs(city.lat - decl))));
    return sunAngle(-altitude, time, false);
  };
  // A first pass from rough hours, then one refinement at the real ones.
  let hours = [5, 12, 15, 18, 19];
  for (let pass = 0; pass < 2; pass++) {
    const at = hours.map((h) => h / 24);
    hours = [
      sunAngle(20, at[0] ?? 0.2, true),
      midDay(at[1] ?? 0.5),
      asr(at[2] ?? 0.6),
      sunAngle(0.833, at[3] ?? 0.75, false),
      sunAngle(18, at[4] ?? 0.8, false),
    ];
  }
  const names = ["Subuh", "Dzuhur", "Ashar", "Maghrib", "Isya"];
  return hours.map((h, i) => ({
    name: names[i] as string,
    // into the city's zone, plus Kemenag's two minutes of ihtiyath
    minutes: Math.round(fix(h + city.tz - city.lon / 15, 24) * 60) + 2,
  }));
}

export interface PrayerState {
  city: PrayerCity;
  /** Today's five, in the city's time. */
  times: PrayerTime[];
  /** Minutes after midnight in the city, right now. */
  nowMinutes: number;
  /** The prayer whose window is open (its time until the next one). */
  current: PrayerTime | null;
  next: PrayerTime;
  /** True in the first half hour of a prayer — when people actually go. */
  justEntered: boolean;
}

/** Where the masjid's clock stands at an instant, in the city's own time. */
export function prayerState(cityId: string, instant: Date): PrayerState {
  const city = prayerCity(cityId);
  const local = new Date(instant.getTime() + city.tz * 3600000);
  const times = prayerTimes(
    city,
    local.getUTCFullYear(),
    local.getUTCMonth() + 1,
    local.getUTCDate(),
  );
  const nowMinutes =
    local.getUTCHours() * 60 + local.getUTCMinutes() + local.getUTCSeconds() / 60;
  let current: PrayerTime | null = null;
  for (const t of times) if (nowMinutes >= t.minutes) current = t;
  const next = times.find((t) => t.minutes > nowMinutes) ?? (times[0] as PrayerTime);
  return {
    city,
    times,
    nowMinutes,
    current,
    next,
    justEntered: Boolean(current && nowMinutes - current.minutes <= 30),
  };
}

export const formatMinutes = (minutes: number): string => {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}.${String(m % 60).padStart(2, "0")}`;
};
