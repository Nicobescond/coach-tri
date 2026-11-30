import { kv, activities, demoMode } from './db.js';
import { addDays, dayIndex, mondayOf, today } from './util.js';

const TRAINING = [
  [],
  [['bike', 'VirtualRide', 'Home trainer seuil', 60, 30, 150, 215],
    ['swim', 'Swim', 'Natation technique', 45, 2.2, 135]],
  [['run', 'Run', 'Fractionné 5 × 1000', 50, 10.5, 160]],
  [['swim', 'Swim', 'Natation endurance', 50, 2.6, 132]],
  [['run', 'Run', 'Footing', 40, 7.5, 140]],
  [['bike', 'Ride', 'Sortie longue à vélo', 180, 85, 138, 175]],
  [['run', 'Run', 'Sortie longue en course à pied', 85, 16, 145]],
];

export async function seedDemo() {
  if (!demoMode) return;
  const date = today();
  const acts = [];
  for (let i = 150; i >= 1; i--) {
    const day = addDays(date, -i);
    const ramp = 0.7 + (150 - i) / 300;
    for (const [sport, type, name, minutes, km, hr, watts] of TRAINING[dayIndex(day)]) {
      acts.push({
        id: acts.length + 1, name, sport, type, date: day, start: `${day}T07:30:00Z`,
        movingTime: Math.round(minutes * 60 * ramp), distance: km * 1000 * ramp,
        avgHr: hr, avgWatts: watts,
      });
    }
  }

  const wellness = {};
  for (let i = 59; i >= 0; i--) {
    const variation = Math.sin(i / 4);
    wellness[addDays(date, -i)] = {
      sleepH: 7 + variation * 0.8, sleepScore: Math.round(75 + variation * 10),
      hrv: Math.round(63 + variation * 6), hrvLow: 55,
      rhr: Math.round(48 - variation * 2), bbHigh: Math.round(80 + variation * 10),
      readiness: Math.round(65 + variation * 15),
    };
  }
  wellness[date] = { ...wellness[date], sleepH: 6.1, sleepScore: 62, readiness: 41 };

  const monday = mondayOf(date);
  const last = acts.at(-1);
  await Promise.all([
    activities.putMany(acts),
    kv.set('profile', { hoursPerWeek: 10, mainSport: 'tri', ftp: 245, runThrPace: 270, css: 105, hrMax: 186, lthr: 160 }),
    kv.set('goals', [
      { id: 'demo-a', name: 'Triathlon de la Côte', date: addDays(monday, 139), type: 'tri-l', priority: 'A', target: 'moins de 6 h' },
      { id: 'demo-b', name: 'Semi-marathon du Canal', date: addDays(monday, 55), type: 'run-21k', priority: 'B', target: '1 h 35' },
    ]),
    kv.set('wellness', wellness),
    kv.set('comments', {
      [last.id]: {
        commentaire: 'Bonne régularité sur cette sortie. Pense à garder les séances faciles avant le prochain entraînement soutenu.',
        points_cles: ['Effort régulier', 'Prochaine séance en endurance'], alerte: '',
      },
    }),
    kv.set('reviews', {
      [date]: {
        bilan: 'Les trois disciplines sont travaillées cette semaine. La récupération est un peu en retrait. Le coach propose une séance facile pour demain.',
        fatigue: 'modérée',
        ajustements: [{
          date: addDays(date, 1), action: 'remplacer', seance: 'Endurance facile',
          raison: 'Garder un effort confortable pendant 30 à 45 minutes.',
        }],
        applied: [],
      },
    }),
  ]);
}
