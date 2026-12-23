import type { CarLook } from '../gfx/car';

const R = (paint: string, finish: number, paint2: string, livery: number, number: number, rim: string, caliper: number, accent = '#c8380e'): CarLook => ({ paint, finish, paint2, livery, number, rim, caliper, accent });

/** The regulars. Every one of them drives the same car as you. */
export const RIVALS: { name: string; look: CarLook }[] = [
  { name: 'I. Moreau', look: R('#123f9c', 1, '#f2f2ee', 1, 27, '#c3c7cd', 1, '#1a4fb8') },
  { name: 'T. Aaltonen', look: R('#e9e4d8', 0, '#c8200c', 3, 8, '#111214', 1, '#b81410') },
  { name: 'K. Sato', look: R('#f2b705', 0, '#0b0b0d', 2, 64, '#111214', 4, '#c89a10') },
  { name: 'L. Ferrante', look: R('#0f3d2c', 1, '#e8d9a8', 4, 19, '#8a5a24', 0, '#8a5a24') },
  { name: 'D. Okafor', look: R('#0b0b0d', 0, '#e05a06', 5, 71, '#c69a3a', 0, '#e05a06') },
  { name: 'M. Lindqvist', look: R('#0f8ea6', 1, '#f2f2ee', 3, 33, '#eeeeea', 2, '#0f8ea6') },
  { name: 'A. Reyes', look: R('#c2255c', 0, '#f2f2ee', 1, 52, '#eeeeea', 4, '#c2255c') },
  { name: 'J. Whitlock', look: R('#a9bccb', 1, '#0d1836', 2, 11, '#5b5f66', 2, '#1a4fb8') },
  { name: 'S. Banerjee', look: R('#4a1f9e', 3, '#c69a3a', 4, 88, '#c69a3a', 0, '#c69a3a') },
  { name: 'R. Castellanos', look: R('#e05a06', 0, '#0d1836', 5, 45, '#111214', 2, '#1a4fb8') },
  { name: 'P. Novak', look: R('#3f8f1e', 1, '#0b0b0d', 3, 16, '#111214', 3, '#3f9a22') },
];
export const SKILLS = [
  { name: 'Rookie', pace: 0.79, spread: 0.05, power: 0.95 },
  { name: 'Club', pace: 0.86, spread: 0.045, power: 0.98 },
  { name: 'Pro', pace: 0.93, spread: 0.035, power: 1 },
  { name: 'Elite', pace: 0.99, spread: 0.022, power: 1.015 },
];
