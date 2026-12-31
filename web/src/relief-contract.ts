/** Contrat de la carte en relief, vue facultative. La page est complète sans elle.
 *
 * Le module s'écrit dans src/relief.ts et exporte `create`. Dès que ce fichier existe, build.ts montre le bouton
 * « Voir en relief ». app.ts n'importe le module et ses contours qu'au premier clic, ou à l'ouverture d'un lien v=relief. */
import type { State } from "./day.ts";

/** GeoJSON de /api/v1/regions, en longitude et latitude. */
export interface Contours {
  features: { id: string; properties: { code: string; nom: string; centre: [number, number] }; geometry: { type: "MultiPolygon"; coordinates: [number, number][][][] } }[];
}

export interface ReliefRegion {
  code: string;
  name: string;
  state: State;
  /** Solde à afficher en hauteur : export au-dessus du plan, import au-dessous. Null si absent ou suspect : à plat, jamais zéro. */
  mw: number | null;
  /** Texte à écrire près de la région, déjà traduit : la valeur reste toujours lisible. */
  label: string;
}

export interface ReliefState {
  /** Dans l'ordre des contours. Toujours douze, y compris les régions sans mesure. */
  regions: ReliefRegion[];
  /** Plus grande valeur absolue retenue sur la journée : l'échelle ne change pas pendant la lecture. */
  scale: number;
  selected: string;
  compared: string | null;
  /** Heure et date écrites, pour le nom accessible de la vue. */
  moment: string;
}

export interface ReliefOptions {
  /** Boîte vide, dimensionnée par la feuille de style. Le module y ajoute son canevas et suit ses changements de taille. */
  element: HTMLElement;
  contours: Contours;
  state: ReliefState;
  /** Clic ou touche sur une région. L'application répond par `update`. */
  onSelect(code: string): void;
  /** Contexte WebGL perdu et non rétabli : l'application appelle `destroy`, puis remet la carte plate. */
  onLost(): void;
}

export interface Relief {
  /** Appelé à chaque pas de lecture (toutes les 250 ms) : doit rester léger. */
  update(state: ReliefState): void;
  /** Rend la mémoire graphique, retire les écouteurs et vide `element`. */
  destroy(): void;
}

export interface ReliefModule {
  /** Mouvement réduit : la vue reste proposée. Le module lit `prefers-reduced-motion`, suit ses changements, et n'anime alors rien :
   * `update` s'applique d'un coup, la caméra ne bouge qu'en réponse directe à un geste.
   * Null si WebGL est absent : l'application garde la carte plate et l'explique. */
  create(options: ReliefOptions): Relief | null | Promise<Relief | null>;
}
