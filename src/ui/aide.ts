/**
 * Aide « Comment ça marche ? » : un court texte par écran, en français simple, sans réseau.
 * Un bouton « ? » ouvre ou ferme le texte ; rien n'est affiché tant qu'on ne le demande pas.
 */
export type HelpKey =
  | 'couverture' | 'mois' | 'album'
  | 'rdv' | 'notes' | 'jeux' | 'defis' | 'idees' | 'flash' | 'reglages';

export const HELP: Record<HelpKey, string> = {
  couverture: 'Touchez un mois pour l’ouvrir, ou glissez vers le haut ou le bas pour passer d’un mois à l’autre. « Notre coin » (♡) réunit vos rendez-vous, jeux et défis ; le petit cœur ♥ rejoue l’ouverture. Les réglages sont dans ⋯, en haut à droite.',
  mois: 'Glissez vers le haut ou le bas pour changer de mois ; la roulette de photos se fait de gauche à droite. Le bouton d’import ajoute vos propres photos ou vidéos : elles restent sur ce téléphone. Le menu ⋯ (en haut à droite) donne accès à tout le reste.',
  album: 'Choisissez d’abord une phrase secrète, la même sur les deux téléphones. Ensuite, envoyez des photos ou un message : ils partent dans un fichier chiffré que l’autre ouvre avec la même phrase. Rien ne passe par un serveur.',
  rdv: 'Ajoutez vos rendez-vous : un titre neutre visible partout, et un titre secret visible seulement ici. « Ajouter à mon agenda » crée un fichier avec le titre neutre uniquement.',
  notes: 'Des listes à cocher et des post-it, à deux. Chaque modification est envoyée à l’autre au prochain échange de fichier (onglet Réglages).',
  jeux: 'Choisissez un jeu parmi les familles. Le niveau de piment utilisé est toujours le plus prudent des deux ; chaque carte peut être passée sans justification. Le niveau se règle dans Réglages.',
  defis: 'Chacun reçoit sa mission secrète ; elles s’emboîtent. La mission de l’autre n’apparaît qu’à la révélation. Les missions voyagent dans un fichier chiffré.',
  flash: 'Une photo qui s’affiche 10 secondes, une seule fois, puis disparaît de ce téléphone. Choisissez une photo, envoyez le fichier chiffré ; l’autre l’ouvre ici. L’app ne peut pas empêcher une capture d’écran : elle empêche seulement l’enregistrement facile.',
  idees: 'Des idées à explorer à deux : votre histoire, vos envies, une capsule à ouvrir plus tard, une surprise à gratter. Les réponses de l’autre ne se révèlent que si vous êtes d’accord tous les deux.',
  reglages: 'Ici, tout se règle : niveau de piment, options sensibles (toutes désactivées au départ), code, phrase secrète et échange de fichiers avec l’autre téléphone. L’assistant de démarrage refait le tour en quelques étapes.',
};

/** Le bouton « ? » et son texte. `host` reçoit le texte juste après l'en-tête. */
export function helpButton(key: HelpKey, isOpen: () => boolean, toggle: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'help__btn';
  b.textContent = '?';
  b.setAttribute('aria-label', 'Comment ça marche ?');
  b.setAttribute('aria-expanded', String(isOpen()));
  b.setAttribute('data-testid', `help-btn-${key}`);
  b.addEventListener('click', toggle);
  return b;
}

export function helpBox(key: HelpKey): HTMLElement {
  const p = document.createElement('div');
  p.className = 'help';
  p.setAttribute('role', 'note');
  p.setAttribute('data-testid', `help-${key}`);
  const t = document.createElement('strong');
  t.textContent = 'Comment ça marche ?';
  const x = document.createElement('p');
  x.textContent = HELP[key];
  p.append(t, x);
  return p;
}

/** Fenêtre d'aide du menu ⋯ (écran courant) : un court texte, un bouton « Compris ». Se ferme au masquage rapide. */
export function showHelp(key: HelpKey): void {
  if (document.querySelector('[data-testid=help-modal]')) return;
  const root = document.createElement('div');
  root.className = 'helpmodal';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Comment ça marche ?');
  root.setAttribute('data-testid', 'help-modal');
  const close = () => {
    document.removeEventListener('cb-hide', close);
    root.remove();
  };
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.textContent = 'Compris';
  ok.setAttribute('data-testid', 'help-close');
  ok.addEventListener('click', close);
  const box = helpBox(key);
  box.removeAttribute('data-testid');
  box.append(ok);
  root.append(box);
  root.addEventListener('pointerdown', (e) => e.target === root && close());
  document.addEventListener('cb-hide', close);
  document.body.append(root);
}
