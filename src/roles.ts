import type { RoleDefinition, RoleId } from './types.js';
import { ROLE_IDS } from './types.js';

export const ROLES: Record<RoleId, RoleDefinition> = {
  chasseur: {
    id: 'chasseur',
    name: 'Chasseur',
    team: 'village',
    description: 'Une dernière balle pour venger sa mort.',
    rule: 'Lorsqu’il meurt, il choisit un autre joueur et l’élimine aussitôt.',
    accent: '#c98b4b',
  },
  cupidon: {
    id: 'cupidon',
    name: 'Cupidon',
    team: 'village',
    description: 'Deux cœurs liés, un destin commun.',
    rule: 'Lors de la première nuit, désigne deux amoureux. Si l’un meurt, l’autre meurt aussi.',
    accent: '#d77c8d',
  },
  loup: {
    id: 'loup',
    name: 'Simple Loup-Garou',
    team: 'loups',
    description: 'Sous la lune, la meute ne fait qu’une.',
    rule: 'Chaque nuit, les loups choisissent ensemble une victime. Ils gagnent à égalité numérique avec les villageois.',
    accent: '#b84a4a',
  },
  petite_fille: {
    id: 'petite_fille',
    name: 'Petite Fille',
    team: 'village',
    description: 'Un regard derrière les arbres.',
    rule: 'Peut espionner les loups. Si un loup la désigne comme suspecte alors qu’elle espionne, elle meurt dans la nuit.',
    accent: '#7ca6a0',
  },
  villageois: {
    id: 'villageois',
    name: 'Simple Villageois',
    team: 'village',
    description: 'Le courage ordinaire des gens du village.',
    rule: 'Ne possède aucun pouvoir nocturne. Sa voix et son vote sont ses seules armes.',
    accent: '#8b9a72',
  },
  sorciere: {
    id: 'sorciere',
    name: 'Sorcière',
    team: 'village',
    description: 'Deux fioles, deux choix irréversibles.',
    rule: 'Possède une potion de guérison et une potion de poison, utilisables une seule fois chacune dans toute la partie.',
    accent: '#8c72ad',
  },
  voleur: {
    id: 'voleur',
    name: 'Voleur',
    team: 'village',
    description: 'Le destin aime les cartes cachées.',
    rule: 'Lors de la première nuit, peut échanger son rôle contre une carte écartée. Sans carte écartée, il conserve son rôle.',
    accent: '#b59a5b',
  },
  voyante: {
    id: 'voyante',
    name: 'Voyante',
    team: 'village',
    description: 'La vérité se murmure à une seule personne.',
    rule: 'Chaque nuit, découvre secrètement le rôle exact d’un autre joueur.',
    accent: '#5f8fb3',
  },
};

export const DEFAULT_ROLE_COUNTS: Record<RoleId, number> = {
  chasseur: 1,
  cupidon: 2,
  loup: 2,
  petite_fille: 2,
  villageois: 2,
  sorciere: 2,
  voleur: 2,
  voyante: 2,
};

export function roleList(): RoleDefinition[] {
  return ROLE_IDS.map((id) => ROLES[id]);
}

export function deckFromCounts(counts: Record<RoleId, number>): RoleId[] {
  return ROLE_IDS.flatMap((id) => Array.from({ length: Math.max(0, counts[id] ?? 0) }, () => id));
}

export function isWolf(roleId: RoleId | null): boolean {
  return roleId === 'loup';
}
