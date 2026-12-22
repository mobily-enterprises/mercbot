// The world's countries, each with the currency people there usually pay in: every ISO 3166-1 alpha-2 code with its
// ISO 4217 currency. A person's country (the start page, "Where are you?", Preferences) is one of these codes, and the
// server checks it against the same list. Where a country has no currency of its own, or two, the one in everyday use
// (Antarctica and Panama: USD). Names come from the runtime (Intl.DisplayNames), in the person's language.

/** Every country code, with its usual currency. */
export const COUNTRIES = Object.freeze(Object.fromEntries(`
AD:EUR AE:AED AF:AFN AG:XCD AI:XCD AL:ALL AM:AMD AO:AOA AQ:USD AR:ARS AS:USD AT:EUR AU:AUD AW:AWG AX:EUR AZ:AZN
BA:BAM BB:BBD BD:BDT BE:EUR BF:XOF BG:EUR BH:BHD BI:BIF BJ:XOF BL:EUR BM:BMD BN:BND BO:BOB BQ:USD BR:BRL BS:BSD
BT:BTN BV:NOK BW:BWP BY:BYN BZ:BZD CA:CAD CC:AUD CD:CDF CF:XAF CG:XAF CH:CHF CI:XOF CK:NZD CL:CLP CM:XAF CN:CNY
CO:COP CR:CRC CU:CUP CV:CVE CW:XCG CX:AUD CY:EUR CZ:CZK DE:EUR DJ:DJF DK:DKK DM:XCD DO:DOP DZ:DZD EC:USD EE:EUR
EG:EGP EH:MAD ER:ERN ES:EUR ET:ETB FI:EUR FJ:FJD FK:FKP FM:USD FO:DKK FR:EUR GA:XAF GB:GBP GD:XCD GE:GEL GF:EUR
GG:GBP GH:GHS GI:GIP GL:DKK GM:GMD GN:GNF GP:EUR GQ:XAF GR:EUR GS:GBP GT:GTQ GU:USD GW:XOF GY:GYD HK:HKD HM:AUD
HN:HNL HR:EUR HT:HTG HU:HUF ID:IDR IE:EUR IL:ILS IM:GBP IN:INR IO:USD IQ:IQD IR:IRR IS:ISK IT:EUR JE:GBP JM:JMD
JO:JOD JP:JPY KE:KES KG:KGS KH:KHR KI:AUD KM:KMF KN:XCD KP:KPW KR:KRW KW:KWD KY:KYD KZ:KZT LA:LAK LB:LBP LC:XCD
LI:CHF LK:LKR LR:LRD LS:LSL LT:EUR LU:EUR LV:EUR LY:LYD MA:MAD MC:EUR MD:MDL ME:EUR MF:EUR MG:MGA MH:USD MK:MKD
ML:XOF MM:MMK MN:MNT MO:MOP MP:USD MQ:EUR MR:MRU MS:XCD MT:EUR MU:MUR MV:MVR MW:MWK MX:MXN MY:MYR MZ:MZN NA:NAD
NC:XPF NE:XOF NF:AUD NG:NGN NI:NIO NL:EUR NO:NOK NP:NPR NR:AUD NU:NZD NZ:NZD OM:OMR PA:USD PE:PEN PF:XPF PG:PGK
PH:PHP PK:PKR PL:PLN PM:EUR PN:NZD PR:USD PS:ILS PT:EUR PW:USD PY:PYG QA:QAR RE:EUR RO:RON RS:RSD RU:RUB RW:RWF
SA:SAR SB:SBD SC:SCR SD:SDG SE:SEK SG:SGD SH:SHP SI:EUR SJ:NOK SK:EUR SL:SLE SM:EUR SN:XOF SO:SOS SR:SRD SS:SSP
ST:STN SV:USD SX:XCG SY:SYP SZ:SZL TC:USD TD:XAF TF:EUR TG:XOF TH:THB TJ:TJS TK:NZD TL:USD TM:TMT TN:TND TO:TOP
TR:TRY TT:TTD TV:AUD TW:TWD TZ:TZS UA:UAH UG:UGX UM:USD US:USD UY:UYU UZ:UZS VA:EUR VC:XCD VE:VES VG:USD VI:USD
VN:VND VU:VUV WF:XPF WS:WST YE:YER YT:EUR ZA:ZAR ZM:ZMW ZW:ZWG
`.trim().split(/\s+/u).map((pair) => pair.split(":"))));

/** Whether `code` is one of the country codes, exactly as kept ("IT", never "it"). */
export const isCountry = (code) => typeof code === "string" && Object.hasOwn(COUNTRIES, code);

/** A country's usual currency ("IT" → "EUR"), or null for a code that isn't a country. */
export const currencyOf = (code) => (isCountry(code) ? COUNTRIES[code] : null);

/**
 * Every country to choose from, named in `language` (the runtime's own when not given) and in that language's order:
 * `[{ value: "DE", title: "Germania", currency: "EUR" }, …]`.
 * @param {string} [language]
 */
export function countryChoices(language) {
  const names = new Intl.DisplayNames(language, { type: "region", fallback: "code" });
  const order = new Intl.Collator(language);
  return Object.entries(COUNTRIES)
    .map(([value, currency]) => ({ value, title: names.of(value) || value, currency }))
    .sort((one, other) => order.compare(one.title, other.title));
}

/**
 * Every currency the runtime knows, named in `language` with its code ("Euro (EUR)") and in that language's order, the
 * usual currency of `country` first: `[{ value: "AUD", title: "Australian Dollar (AUD)" }, …]`. A country's currency
 * this runtime doesn't know is still offered, by its code.
 * @param {string} [language]
 * @param {string | null} [country]
 */
export function currencyChoices(language, country) {
  const names = new Intl.DisplayNames(language, { type: "currency", fallback: "code" });
  const order = new Intl.Collator(language);
  const first = currencyOf(country);
  const choice = (value) => ({ value, title: `${names.of(value) || value} (${value})` });
  const rest = Intl.supportedValuesOf("currency").filter((code) => code !== first).map(choice)
    .sort((one, other) => order.compare(one.title, other.title));
  return first ? [choice(first), ...rest] : rest;
}

/**
 * The time zones that say which country a browser is in, for a language that names none ("en" in Sydney): the
 * zones of the countries with the most people, and one zone or prefix for each, never a full list. A zone not here
 * leaves the guess to the language.
 */
const zoneTable = (pairs) => Object.freeze(Object.fromEntries(pairs.trim().split(/\s+/u).map((pair) => pair.split(":"))));
const ZONE_PREFIXES = zoneTable("Australia/:AU Canada/:CA US/:US Brazil/:BR Mexico/:MX NZ:NZ");
const ZONES = zoneTable(`
Europe/Rome:IT Europe/London:GB Europe/Dublin:IE Europe/Paris:FR Europe/Berlin:DE Europe/Madrid:ES Europe/Lisbon:PT
Europe/Amsterdam:NL Europe/Brussels:BE Europe/Zurich:CH Europe/Vienna:AT Europe/Stockholm:SE Europe/Oslo:NO
Europe/Copenhagen:DK Europe/Helsinki:FI Europe/Warsaw:PL Europe/Prague:CZ Europe/Budapest:HU Europe/Athens:GR
Europe/Bucharest:RO Europe/Sofia:BG Europe/Kyiv:UA Europe/Kiev:UA Europe/Istanbul:TR Europe/Moscow:RU
Europe/Malta:MT Asia/Tokyo:JP Asia/Seoul:KR Asia/Shanghai:CN Asia/Hong_Kong:HK Asia/Taipei:TW Asia/Singapore:SG
Asia/Kuala_Lumpur:MY Asia/Bangkok:TH Asia/Jakarta:ID Asia/Manila:PH Asia/Ho_Chi_Minh:VN Asia/Kolkata:IN
Asia/Calcutta:IN Asia/Karachi:PK Asia/Dhaka:BD Asia/Dubai:AE Asia/Riyadh:SA Asia/Jerusalem:IL Asia/Tehran:IR
Africa/Johannesburg:ZA Africa/Lagos:NG Africa/Cairo:EG Africa/Nairobi:KE Africa/Casablanca:MA America/New_York:US
America/Chicago:US America/Denver:US America/Phoenix:US America/Los_Angeles:US America/Anchorage:US
Pacific/Honolulu:US America/Toronto:CA America/Vancouver:CA America/Edmonton:CA America/Winnipeg:CA
America/Halifax:CA America/Mexico_City:MX America/Bogota:CO America/Lima:PE America/Santiago:CL
America/Argentina/Buenos_Aires:AR America/Buenos_Aires:AR America/Sao_Paulo:BR America/Caracas:VE
Pacific/Auckland:NZ Pacific/Fiji:FJ
`);

function zoneCountry(timeZone) {
  if (Object.hasOwn(ZONES, timeZone)) return ZONES[timeZone];
  const prefix = Object.keys(ZONE_PREFIXES).find((start) => timeZone.startsWith(start));
  return prefix ? ZONE_PREFIXES[prefix] : null;
}

function regionOf(language, maximized) {
  try {
    const locale = new Intl.Locale(language);
    const region = (maximized ? locale.maximize() : locale).region;
    return isCountry(region) ? region : null;
  } catch {
    return null;
  }
}

/**
 * Where the browser is, as a guess to pre-choose and nothing more: the region its language names ("en-AU"), else the
 * country of its time zone ("en" in Australia/Sydney), else the language's own country ("it" → Italy), else null.
 * @param {{ language?: string, timeZone?: string }} [browser] the browser's own when not given
 */
export function guessCountry({ language = globalThis.navigator?.language || "", timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "" } = {}) {
  if (!language) return timeZone ? zoneCountry(timeZone) : null;
  return regionOf(language, false) || (timeZone && zoneCountry(timeZone)) || regionOf(language, true);
}
