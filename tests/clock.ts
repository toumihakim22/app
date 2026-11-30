// Horloge des tests qui examinent le classement de la semaine en cours sur les données d'exemple. Celles-ci placent le
// dernier relevé des vues 2 heures avant leur création : pendant les premières heures d'une semaine (lundi après 00:00,
// heure d'Alger), la semaine en cours n'a encore aucun relevé et son classement est vide. C'est le bon comportement, mais
// ces tests échoueraient alors quelques heures par semaine (en CI comme en local), de même qu'une suite lancée juste avant
// le changement de semaine, qui le franchirait en cours de route. Ils avancent donc l'horloge de leur processus hors de
// ces fenêtres ; le temps continue de s'écouler normalement.
import { weekStart } from "../lib/server/rules";

const HOUR = 3_600_000, WEEK = 7 * 24 * HOUR;

/**
 * Pendant les `hours` premières heures d'une semaine du classement, ou les `minutesBefore` dernières minutes de la
 * précédente, avance Date (Date.now(), new Date()) jusqu'à la fin de ces premières heures, plus une minute. Renvoie le
 * décalage appliqué en ms (0 hors de ces fenêtres).
 */
export function avoidWeekStart(hours = 3, minutesBefore = 15): number {
  const RealDate = Date, now = RealDate.now(), start = weekStart(now);
  const target = now < start + hours * HOUR ? start + hours * HOUR : now >= start + WEEK - minutesBefore * 60_000 ? start + WEEK + hours * HOUR : null;
  if (target === null) return 0;
  const offset = target - now + 60_000;
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [RealDate.now() + offset], newTarget),
    apply: () => new RealDate(RealDate.now() + offset).toString(),
    get: (target, prop, receiver) => (prop === "now" ? () => RealDate.now() + offset : Reflect.get(target, prop, receiver)),
  });
  return offset;
}
