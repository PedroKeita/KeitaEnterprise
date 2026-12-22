// Routine schedules (Figma W26, W39): every day, every week on a weekday, or every month on a day, at a time.
// Pure: when the next run is, and how to say it.

export interface Agenda { repete: 'dia' | 'semana' | 'mes'; dia?: number; hora: string }
const WEEKDAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];

export function validAgenda(a: any): Agenda {
  const repete = a?.repete === 'semana' || a?.repete === 'mes' ? a.repete : 'dia';
  const hora = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(a?.hora ?? '')) ? String(a.hora) : '08:00';
  if (repete === 'semana') { const d = Number(a?.dia); return { repete, dia: Number.isInteger(d) && d >= 0 && d <= 6 ? d : 1, hora }; }
  if (repete === 'mes') { const d = Number(a?.dia); return { repete, dia: Number.isInteger(d) && d >= 1 && d <= 28 ? d : 1, hora }; }
  return { repete, hora };
}

/** The first scheduled moment strictly after `after` (local time). */
export function nextRun(agenda: Agenda, after: number): number {
  const a = validAgenda(agenda);
  const [h, m] = a.hora.split(':').map(Number);
  const d = new Date(after);
  d.setSeconds(0, 0);
  d.setHours(h, m);
  if (a.repete === 'dia') { if (d.getTime() <= after) d.setDate(d.getDate() + 1); return d.getTime(); }
  if (a.repete === 'semana') {
    let add = (a.dia! - d.getDay() + 7) % 7;
    if (add === 0 && d.getTime() <= after) add = 7;
    d.setDate(d.getDate() + add);
    return d.getTime();
  }
  d.setDate(a.dia!);
  if (d.getTime() <= after) { d.setDate(1); d.setMonth(d.getMonth() + 1); d.setDate(a.dia!); d.setHours(h, m); }
  return d.getTime();
}

/** "Every day, 08:00" · "Mondays, 07:30" · "1st of the month, 09:00". */
export function agendaText(agenda: Agenda) {
  const a = validAgenda(agenda);
  if (a.repete === 'dia') return `Every day, ${a.hora}`;
  if (a.repete === 'semana') return `${WEEKDAYS[a.dia!]}, ${a.hora}`;
  const n = a.dia!, suffix = n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th';
  return `${n}${suffix} of the month, ${a.hora}`;
}
