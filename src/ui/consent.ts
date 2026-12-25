/**
 * Textes de consentement des options sensibles : UNE seule source, utilisée par les réglages ET par l'assistant de démarrage.
 * L'assistant n'affaiblit rien : activer une option y demande exactement la même confirmation que dans les réglages.
 */
export const SL_RULES = 'Entre vous deux, en lieu privé : jamais là où quelqu’un pourrait vous voir ou vous surprendre. Chaque carte est une proposition : l’autre peut la passer à tout moment, sans avoir à se justifier. Un mot d’arrêt, et tout s’arrête.';
export const SL_CONFIRM = 'Le niveau « Sans limite » propose des cartes très explicites, au vocabulaire cru. Activez-le seulement si vous êtes adultes, tous les deux consentants.';
export const LA_CONFIRM = 'Ajoute des questions de fantasme sur des lieux risqués ou interdits : on en parle seulement, jamais on ne le fait. Les actions proposées restent dans des lieux privés, à l’abri de tous les regards.';
export const MEDIA_CONFIRM = 'Ces défis demandent une photo ou une vidéo de VOUS, chez vous, envoyée par le canal chiffré. Rien n’est jamais enregistré dans la galerie du téléphone. Chacun peut supprimer ses médias, et désactiver ce réglage, à tout moment.';
export const MEDIA_LEGAL = 'Rappel : en France, fixer ou diffuser l’image d’une personne dans l’intimité sans son consentement est un délit (Code pénal, art. 226-1 et 226-2-1).';

/** Une phrase d'explication par option (assistant de démarrage et réglages). */
export const EXPLAIN = {
  sl: 'Des cartes très explicites, réservées aux adultes consentants ; elles ne s’ouvrent que si vous l’avez activé tous les deux.',
  la: 'Des questions de fantasme sur des lieux audacieux, en paroles seulement ; ouvert seulement si vous l’avez activé tous les deux.',
  jouets: 'Un inventaire facultatif : seuls les jouets cochés par vous deux servent aux cartes, et ce que l’autre ne coche pas ne vous est jamais montré.',
  media: 'Des défis qui demandent une photo ou une vidéo intime de vous, envoyée par fichier chiffré ; jamais dans la galerie.',
} as const;

/** « Notre boîte à jouets » : inventaire facultatif, désactivé par défaut. */
export const JOUETS_CONFIRM = 'La boîte à jouets est facultative. Chacun coche, chez soi, les jouets qu’il possède ou aimerait essayer. Un jouet n’apparaît dans les cartes que si vous l’avez coché tous les deux ; ce que l’autre n’a pas coché ne vous est jamais montré. Activez-la seulement si vous êtes adultes, tous les deux consentants.';
export const JOUETS_RULES = 'Seulement des jouets conçus pour cet usage, avec un mot d’arrêt. Jamais d’étranglement ni de privation d’air, jamais d’attaches sans libération rapide, jamais de jouet piloté par une application, jamais de tiers, de sommeil ni d’enregistrement. « Passer » est toujours possible.';
