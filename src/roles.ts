import type { RoleDefinition, RoleId } from './types.js';
import { ROLE_IDS } from './types.js';

export const ROLES: Record<RoleId, RoleDefinition> = {
  chasseur: {
    id: 'chasseur',
    name: 'Chasseur',
    team: 'village',
    description: 'Une dernière balle pour venger sa mort.',
    rule: 'Lorsqu’il meurt, il doit choisir un autre joueur vivant et l’éliminer aussitôt. Il ne peut pas passer son tir.',
    accent: '#c98b4b',
  },
  cupidon: {
    id: 'cupidon',
    name: 'Cupidon',
    team: 'village',
    description: 'Deux cœurs liés, un destin commun.',
    rule: 'Lors de la première nuit, désigne deux amoureux. Si l’un meurt, l’autre meurt aussi. Seule une paire formée d’un Loup-Garou et d’un Villageois gagne ensemble lorsqu’elle est seule en vie.',
    accent: '#d77c8d',
  },
  loup: {
    id: 'loup',
    name: 'Simple Loup-Garou',
    team: 'loups',
    description: 'Sous la lune, la meute ne fait qu’une.',
    rule: 'Chaque nuit, les loups choisissent ensemble une victime. Ils gagnent lorsque le dernier Villageois est éliminé.',
    accent: '#b04343',
  },
  petite_fille: {
    id: 'petite_fille',
    name: 'Petite Fille',
    team: 'village',
    description: 'Un regard derrière les arbres.',
    rule: 'Pendant le vote des loups, peut ouvrir les yeux à tout moment pour découvrir leur cible. Aucun suspect ni mort liée à l’espionnage.',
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
    rule: 'Lors de la première nuit, peut échanger son rôle contre une carte écartée. Si les deux cartes écartées sont des Loups-Garous, il doit obligatoirement en prendre une.',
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
  salvateur: {
    id: 'salvateur',
    name: 'Salvateur',
    team: 'village',
    description: 'Une main protectrice veille sur le village pendant son sommeil.',
    rule: 'Chaque nuit, protège un joueur vivant, y compris vous-même : il résiste uniquement à la morsure des loups. Le poison, le chagrin des amoureux et la balle du Chasseur ne sont pas couverts. Impossible de protéger la même personne deux nuits de suite.',
    accent: '#c9a75d',
  },
};

export const DEFAULT_ROLE_COUNTS: Record<RoleId, number> = {
  chasseur: 1,
  cupidon: 1,
  loup: 2,
  petite_fille: 1,
  villageois: 6,
  sorciere: 1,
  voleur: 1,
  voyante: 1,
  salvateur: 1,
};

export function maxCountForRole(roleId: RoleId): number {
  return roleId === 'loup' || roleId === 'villageois' ? 18 : 1;
}

export function normalizeRoleCounts(counts: Record<RoleId, number>): Record<RoleId, number> {
  const normalized = { ...counts };
  let transferred = 0;
  for (const roleId of ROLE_IDS) {
    const current = Math.max(0, Math.floor(normalized[roleId] ?? 0));
    const maximum = maxCountForRole(roleId);
    if (current > maximum) {
      transferred += current - maximum;
      normalized[roleId] = maximum;
    } else {
      normalized[roleId] = current;
    }
  }
  if (transferred > 0) {
    const villagersAdded = Math.min(transferred, maxCountForRole('villageois') - normalized.villageois);
    normalized.villageois += villagersAdded;
    transferred -= villagersAdded;
  }
  if (transferred > 0) {
    normalized.loup = Math.min(maxCountForRole('loup'), normalized.loup + transferred);
  }
  return normalized;
}

export function fitRoleCountsToPlayerCount(counts: Record<RoleId, number>, playerCount: number): Record<RoleId, number> {
  const result = normalizeRoleCounts(counts);
  const targetSize = playerCount + 2;
  const desiredLoups = Math.max(1, Math.ceil(playerCount / 6));
  const minVillagers = Math.max(1, Math.floor(playerCount / 3));
  const deckSize = () => Object.values(result).reduce((sum, count) => sum + count, 0);
  const specialIds = () => [...ROLE_IDS].reverse().filter((roleId) => roleId !== 'loup' && roleId !== 'villageois');
  const specialCount = () => specialIds().reduce((sum, roleId) => sum + result[roleId], 0);
  const removeSpecial = () => {
    const roleId = specialIds().find((candidate) => result[candidate] > 0);
    if (!roleId) return false;
    result[roleId] -= 1;
    return true;
  };
  const maxSpecial = Math.max(0, targetSize - desiredLoups - minVillagers);
  while (deckSize() > targetSize && specialCount() > maxSpecial && removeSpecial()) {}
  const loupTarget = Math.min(result.loup, desiredLoups);
  while (deckSize() > targetSize && result.loup > loupTarget && result.loup > 1) result.loup -= 1;
  while (deckSize() > targetSize && result.villageois > minVillagers) result.villageois -= 1;
  while (deckSize() > targetSize && removeSpecial()) {}
  while (deckSize() > targetSize && result.loup > 1) result.loup -= 1;
  while (deckSize() > targetSize && result.villageois > 0) result.villageois -= 1;
  while (deckSize() < targetSize) {
    if (result.villageois < maxCountForRole('villageois')) {
      result.villageois += 1;
      continue;
    }
    if (result.loup < maxCountForRole('loup')) {
      result.loup += 1;
      continue;
    }
    break;
  }
  if (result.loup === 0) {
    const donor = result.villageois > 0 ? 'villageois' : specialIds().find((roleId) => result[roleId] > 0);
    if (donor) {
      result[donor] -= 1;
      result.loup += 1;
    }
  }
  while (result.villageois < minVillagers && deckSize() > result.villageois + 1) {
    const donor = specialIds().find((roleId) => result[roleId] > 0);
    if (donor) {
      result[donor] -= 1;
      result.villageois += 1;
      continue;
    }
    if (result.loup > 1) {
      result.loup -= 1;
      result.villageois += 1;
      continue;
    }
    break;
  }
  return result;
}

export function roleList(): RoleDefinition[] {
  return ROLE_IDS.map((id) => ROLES[id]);
}

export function deckFromCounts(counts: Record<RoleId, number>): RoleId[] {
  return ROLE_IDS.flatMap((id) => Array.from({ length: Math.max(0, counts[id] ?? 0) }, () => id));
}

export function isWolf(roleId: RoleId | null): boolean {
  return roleId === 'loup';
}
