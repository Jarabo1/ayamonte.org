'use strict';
/**
 * agendaParser.js — Extrae eventos de agenda a partir de texto extraído de un PDF
 * (por ejemplo, el Boletín Turístico mensual de Ayamonte) o texto pegado manualmente.
 */

const MONTHS = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6,
  julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12
};

const DAYS_RE = '(?:LUNES|MARTES|MI[ÉE]RCOLES|JUEVES|VIERNES|S[ÁA]BADO|DOMINGO)';
const MONTHS_RE = '(?:ENERO|FEBRERO|MARZO|ABRIL|MAYO|JUNIO|JULIO|AGOSTO|SEPTIEMBRE|SETIEMBRE|OCTUBRE|NOVIEMBRE|DICIEMBRE)';

const SKIP_LINE_RE = /^(?:BOLET[ÍI]N TUR[ÍI]STICO|AYAMONTE(?:\s+Destino Inteligente)?|DICIEMBRE \d{4}|ENERO \d{4}|ACTIVIDADES(?:\s+MENSUALES)?|Compromiso|de?\s*Calidad\s*Tur[íi]stica|Adherido|\d+\/\d+|N[º°]\s*\d+)$/i;

const STOP_SECTIONS_RE = /^(?:HORARIOS?\s+MISAS|SERVICIOS\s+TUR[ÍI]STICOS|AGENCIAS\s+DE\s+VIAJE|ALQUILERES|TRAVES[ÍI]AS\s*-|VISITAS\s+GUIADAS|SENDEROS|FARMACIAS(?:\s+DE\s+GUARDIA)?|TABLA\s+DE\s+MAREAS|HORARIOS?\s+INVIERNO|PARADAS\s+DE\s+AUTOB[ÚU]S|HORARIO\s+FERRY|OFICINA\s+DE\s+TURISMO)/i;

const TIME_RE = /(?:A partir de las\s+)?(\d{1,2}[:.]\d{2})\s*(?:h\.?|H\.?)?(?:\s*(?:a|-|y)\s*\d{1,2}[:.]\d{2}\s*(?:h\.?|H\.?)?)?/i;

const LOCATION_HINT_RE = /^(?:Paseo|Plaza|Plazas|Calle|C\/|Avda\.?|Avenida|Teatro|C\.C\.|Centro|Ecomuseo|Parroquia|Capilla|Auditorio|Barriada|Bda\.|Punta del Moral|Pozo del Camino|Isla Canela|Costa Esuri|Embarcadero|M[óo]dulo|Convento|Puerta Ancha|Calles del|Salida|Ayuntamiento|M[úu]sica en|Ciudad de|Asociaci[óo]n|Cafeter[íi]a|Seda Espacio|Galer[íi]a)/i;

function pad2(n) {
  return String(n).padStart(2, '0');
}

function isoDate(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function detectInitialMonthYear(text, opts = {}) {
  const now = new Date();
  let year = Number(opts.defaultYear) || now.getFullYear();
  let month = Number(opts.defaultMonth) || (now.getMonth() + 1);

  const headerMatch = text.match(new RegExp(`(${MONTHS_RE})\\s+(20\\d{2})`, 'i'));
  if (!opts.defaultMonth && headerMatch) {
    month = MONTHS[headerMatch[1].toLowerCase()] || month;
    if (!opts.defaultYear) year = Number(headerMatch[2]);
  }
  return { year, month };
}

function parseDayHeading(line, currentYear, currentMonth) {
  // Ej: "SÁBADO 2 ENERO", "LUNES 7", "MARTES 22 DICIEMBRE"
  const m1 = line.match(new RegExp(`^${DAYS_RE}\\s+(\\d{1,2})(?:\\s+(?:DE\\s+)?(${MONTHS_RE}))?(?:\\s+(20\\d{2}))?$`, 'i'));
  if (m1) {
    const day = Number(m1[1]);
    if (day < 1 || day > 31) return null;
    let month = currentMonth;
    let year = currentYear;
    if (m1[2]) {
      const nextMonth = MONTHS[m1[2].toLowerCase()];
      if (nextMonth) {
        if (nextMonth < currentMonth && currentMonth >= 11 && nextMonth <= 2) {
          year = currentYear + 1;
        }
        month = nextMonth;
      }
    }
    if (m1[3]) year = Number(m1[3]);
    return { year, month, day };
  }

  // Ej: "12 de diciembre" o "3 de enero de 2027"
  const m2 = line.match(new RegExp(`^(\\d{1,2})\\s+de\\s+(${MONTHS_RE})(?:\\s+de\\s+(20\\d{2}))?$`, 'i'));
  if (m2) {
    const day = Number(m2[1]);
    const month = MONTHS[m2[2].toLowerCase()];
    const year = m2[3] ? Number(m2[3]) : (month < currentMonth && currentMonth >= 11 && month <= 2 ? currentYear + 1 : currentYear);
    if (day >= 1 && day <= 31 && month) return { year, month, day };
  }

  // Ej: "2026-12-12" o "12/12/2026"
  const mIso = line.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (mIso) return { year: Number(mIso[1]), month: Number(mIso[2]), day: Number(mIso[3]) };

  const mEs = line.match(/^(\d{1,2})\/(\d{1,2})\/(20\d{2})$/);
  if (mEs) return { year: Number(mEs[3]), month: Number(mEs[2]), day: Number(mEs[1]) };

  return null;
}

function normalizeTime(raw) {
  const m = String(raw || '').match(/(\d{1,2})[:.](\d{2})/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${pad2(h)}:${pad2(min)}`;
}

function inferSection(title) {
  const t = String(title || '').toLowerCase();
  if (/carrera|torneo|f[úu]tbol|gimnasia|p[áa]del|deporte|san silvestre/.test(t)) return 'deportes';
  if (/recogida|alimentos|solidari|merienda|sorteo/.test(t)) return 'sociedad';
  if (/excursi[óo]n|turismo|ruta|sendero/.test(t)) return 'turismo';
  return 'cultura';
}

function parseAgendaText(rawText, opts = {}) {
  const text = String(rawText || '').replace(/\r/g, '\n');
  const initial = detectInitialMonthYear(text, opts);
  let curYear = initial.year;
  let curMonth = initial.month;
  let curDate = null;

  const lines = text
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l && !SKIP_LINE_RE.test(l));

  const events = [];
  let buffer = [];

  function flushBuffer() {
    if (!curDate || !buffer.length) {
      buffer = [];
      return;
    }
    // Buscar líneas con hora para partir múltiples eventos dentro del mismo bloque
    let titleParts = [];
    let location = null;
    let time = null;
    let descParts = [];

    const pushCurrent = () => {
      const title = titleParts.join(' ').trim();
      if (title.length >= 4 && !/^(?:DICIEMBRE|ENERO|ACTIVIDADES)/i.test(title)) {
        events.push({
          event_date: curDate,
          event_time: time,
          title: title.slice(0, 160),
          location: location ? location.slice(0, 140) : null,
          description: descParts.length ? descParts.join(' ').slice(0, 260) : null,
          section: inferSection(title)
        });
      }
      titleParts = [];
      location = null;
      time = null;
      descParts = [];
    };

    for (const line of buffer) {
      const tMatch = line.match(TIME_RE);
      if (tMatch && line.length <= 45) {
        time = normalizeTime(tMatch[1]);
        if (line.length > tMatch[0].length + 2) descParts.push(line);
        pushCurrent();
        continue;
      }

      if (!location && LOCATION_HINT_RE.test(line)) {
        location = line;
        continue;
      }

      if (titleParts.length && location && !time && line.length < 70) {
        // Probable continuación de lugar
        location = `${location} ${line}`.trim();
        continue;
      }

      if (titleParts.length >= 2 && line.length > 12 && /^[A-ZÁÉÍÓÚÑ"“]/.test(line) && location) {
        pushCurrent();
      }
      titleParts.push(line);
    }
    pushCurrent();
    buffer = [];
  }

  for (const line of lines) {
    if (STOP_SECTIONS_RE.test(line)) {
      flushBuffer();
      break;
    }

    const dayInfo = parseDayHeading(line, curYear, curMonth);
    if (dayInfo) {
      flushBuffer();
      curYear = dayInfo.year;
      curMonth = dayInfo.month;
      curDate = isoDate(curYear, curMonth, dayInfo.day);
      continue;
    }

    if (curDate) {
      buffer.push(line);
    }
  }
  flushBuffer();

  // Deduplicar por fecha + título normalizado
  const seen = new Set();
  return events.filter((ev) => {
    const key = `${ev.event_date}|${ev.title.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

module.exports = { parseAgendaText };
