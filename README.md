# ⚓ Vigie (ex-AnchorWatch Web)

Alarme de mouillage, navigation, carte, routes et mémo marin. Version web de l'app AnchorWatch,
renommée Vigie en v1.10 puisqu'elle ne sert plus seulement au mouillage (l'adresse du site ne change pas). Elle est **gratuite, permanente, sans compte Apple et
fonctionne hors ligne** une fois installée. Elle reprend le moteur de l'app iOS, porté en
JavaScript (`core.js`) et couvert par les mêmes tests.

## Ce qu'elle fait

- **Mouiller l'ancre** : position GPS moyennée sur 5 s, décalage téléphone → étrave (cap saisi ou
  boussole), heure pré-remplie.
- **Rayon** manuel, ou calculé à partir de la chaîne, de la sonde, de la hauteur d'étrave, de la
  marée et des marges. Avertissements en cas de touage court ou de chaîne insuffisante.
- **Ancre déplaçable** : en la faisant glisser sur le radar ou avec les flèches (1 m), puis
  verrouillée.
- **Surveillance** : pré-alarme (85 %) avec hystérésis, sortie confirmée par 2 positions (ou
  immédiate si elle est certaine), alarme si la précision GPS est dégradée ou le signal perdu
  pendant 60 s.
- **Alarme** : sirène en boucle et écran rouge clignotant. Elle reste active jusqu'à l'acquittement,
  avec sourdine (2 min par défaut) puis reprise si le problème persiste.
- **Radar** hors ligne : cercle, pré-alarme, trace, précision, route. Affichage de la distance, du
  maximum, de la dérive (m/min et temps estimé avant la limite), de la vitesse et de la durée.
- **Boussole** : rose animée sur l'accueil, cap affiché pendant la surveillance, bateau orienté sur le
  radar, cap pris en direct pour le décalage étrave (autorisation demandée au premier toucher sur iPhone).
- **Cartes** sous le radar : plan OpenStreetMap ou satellite Esri, balisage OpenSeaMap, zoom ＋/－,
  bouton 🗺️ pour changer de fond. Les tuiles affichées sont gardées en cache pour un usage hors ligne :
  ouvrez la zone du mouillage avant de perdre le réseau.
- **Onglet Navigation** : SOG, COG, cap boussole, COG et SOG moyennes (1, 5 ou 15 min), SOG max,
  distance parcourue en milles (comptée au-delà de ~1 nd, remise à zéro manuelle) et gîte
  (inclinomètre, max bâbord/tribord, bouton Zéro). Téléphone fixé dans l'axe du bateau.
- **Carnet de bord** (activable, onglet Navigation) : une entrée toutes les 15, 20, 30 min ou 1 h, à
  heure ronde : date, heure, position, cap, COG, SOG, gîte, distance.
  Entrée manuelle possible. Un créneau manqué (app masquée) est rattrapé à la réouverture et signalé.
  Export CSV (tableur) et GPX (carte).
- **Onglet Mémo** (hors ligne, avec schémas) : balisage latéral, cardinales, autres marques,
  rythmes des feux, feux des navires, feux et marques particuliers, signaux sonores, règles de barre,
  mouillage, VHF et urgence (MAYDAY, PAN PAN, CROSS 196), **tailles minimales de pêche de loisir**
  (poissons, crustacés, coquillages ; Atlantique-Manche et Méditerranée, d'après l'arrêté du
  26 octobre 2012 modifié, version du 14 janvier 2026 : à revérifier, des arrêtés locaux peuvent être
  plus stricts). Contenu dans `memo.js`.
- **Fenêtre d'installation** : sur iPhone et Android, une fenêtre explique à l'ouverture comment
  ajouter l'app à l'écran d'accueil (au plus une fois par jour, « Ne plus afficher » possible ; aussi
  dans les réglages). Sur Android avec Chrome, un bouton « Installer maintenant » lance l'installation.
- **Points GPS** (onglet Navigation) : un toucher enregistre la position comme coin de pêche,
  mouillage, danger ou point. Liste avec distance et relèvement, renommage, export GPX, et guidage
  par flèche vers le point choisi.
- **Onglet Carte** : carte nord en haut qui suit le bateau (déplacement au doigt, pincement pour
  zoomer, bouton ⌖ pour revenir au bateau). Elle affiche la trace, le vecteur de route (position dans
  6 min), les points GPS, les zones de danger et les routes. Trace exportable en GPX.
- **Routes** : tracé en touchant la carte (ou vos points GPS), enregistrement, démarrage dans un sens
  ou dans l'autre, export GPX. En navigation : point visé, distance, relèvement, écart de route (avec
  le côté où corriger), VMG, heure d'arrivée au point et en fin de route. Passage automatique au point
  suivant dans le rayon d'arrivée ou quand la perpendiculaire est franchie. Rappel sur l'onglet
  Navigation et flèche de guidage.
- **Import de routes** (onglet Carte, bouton 📥 Importer) : GPX (route, trace ou points), KML/KMZ et
  RTZ, par exemple exportés de Weather4D, TimeZero, Navionics ou OpenCPN. Une route de plus de
  30 points (routage) peut être simplifiée en gardant les changements de cap. Les heures de passage
  d'un routage sont gardées : au départ, l'app propose de les recaler sur l'heure actuelle, puis
  affiche l'avance ou le retard sur le routage. Sur Android, l'app installée apparaît aussi dans le
  menu « Partager » des autres apps. Lecture dans `routeimport.js`.
- **Alarmes de navigation** : écart de route au-delà d'un seuil (après 10 s, sourdine 2 min) et
  approche d'un point ⚠️ danger (sourdine 10 min).
- **Homme à la mer (MOB)** : bouton rouge, à maintenir 1 s. Il enregistre la position de la chute
  et affiche une grande flèche vers elle, avec la distance, le relèvement, le temps écoulé et les
  consignes (bouée, MAYDAY). La flèche suit la boussole, sinon la route GPS, sinon le nord.
  L'événement est noté dans le carnet de bord, et la procédure reprend si la page est rechargée.
- **Mon bateau** (réglages) : nom, MMSI (contrôlé : 9 chiffres), indicatif radio, immatriculation.
  Une bibliothèque de modèles courants (`boats.js`) remplit la longueur, la largeur, le tirant d'eau et
  le déplacement :
  - Beneteau, Jeanneau, Lagoon et Excess (groupe Beneteau) ;
  - Dufour, Bavaria, Hanse et Pogo.

  Les valeurs sont indicatives et modifiables. L'app s'en sert à plusieurs endroits :
  - au mouillage, elle affiche l'eau sous la quille et le cercle balayé par la poupe ;
  - l'écran MOB propose un message MAYDAY prérempli ;
  - la fiche VHF du mémo affiche l'identité du bateau en tête.
- **Style voilier ou bateau à moteur** (réglages) : en moteur, la gîte est masquée et le bateau est
  dessiné en vedette.
- **Journal** des 30 derniers mouillages, export **GPX / CSV / JSON**.
- **Reprise automatique** de la surveillance si la page est rechargée.
- **11 langues** : français, anglais, espagnol, portugais, néerlandais, italien, danois, finnois,
  suédois, japonais et chinois. La langue est détectée automatiquement et peut être changée dans les
  réglages ou dès l'écran d'avertissement. Le mémo est traduit, schémas compris.
- **Réglages** :
  - apparence : thème sombre, clair ou automatique, 6 couleurs, 4 tailles de texte, mode nuit rouge ;
  - unités : longueurs en m ou ft, vitesse en nd, km/h ou m/s, distance en NM ou km, coordonnées en
    degrés-minutes, DMS ou décimales ;
  - cap magnétique ou vrai, avec saisie de la déclinaison ;
  - son de l'alarme (sirène, bips, corne de brume) et vibration ;
  - onglet de démarrage et écran toujours allumé ;
  - **sauvegarde et restauration** de toutes les données dans un fichier JSON, pour changer de
    téléphone.

## ⚠️ Limites (à lire)

Safari **suspend la page et le GPS dès que l'écran s'éteint ou qu'une autre app passe au premier
plan**. Pendant le mouillage :

1. laissez Vigie **ouverte au premier plan** ;
2. gardez **l'écran allumé**. L'app le demande automatiquement (Wake Lock) ; sinon, réglez
   *Réglages › Luminosité et affichage › Verrouillage automatique › Jamais* ;
3. **branchez l'iPhone** ;
4. mettez **le volume au maximum** et testez l'alarme (*Réglages › Tester l'alarme*), en mode
   silencieux comme en mode normal.

Si l'app a été masquée, elle l'indique au retour (« surveillance interrompue X min »). Après 60 s
sans position, elle déclenche l'alarme « signal GPS perdu ».

Il n'y a ni notification ni alerte critique quand l'iPhone est verrouillé : seule l'app native
peut le faire.

## Installation sur l'iPhone

1. Ouvrez l'adresse de l'app dans **Safari** (pas Chrome).
2. **Partager ⬆︎ › Sur l'écran d'accueil**.
3. Lancez-la depuis l'icône et acceptez la localisation (**Position exacte**). Elle fonctionne
   ensuite sans réseau.

## Héberger l'app

Il faut une adresse **https** : la localisation est refusée sur une page non sécurisée. Il suffit
d'un hébergement de fichiers statiques, sans serveur ni base de données :

- **GitHub Pages** : publication du dossier `WebApp/` (dépôt public, ou compte GitHub payant pour
  un dépôt privé) ;
- **Netlify Drop** ([app.netlify.com/drop](https://app.netlify.com/drop)) : glissez le dossier
  `WebApp`. Créez un compte gratuit pour que le site ne soit pas supprimé.

Pour publier une nouvelle version, modifiez `CACHE` dans `sw.js`. Sinon, les iPhone garderont
l'ancienne version en cache. Publiez tous les fichiers d'une version (y compris `lang/`) **avant**
de changer `CACHE`.

## Développement

```bash
cd WebApp
node --test tests/*.test.mjs        # 19 tests du moteur
python3 -m http.server 8000         # puis http://localhost:8000
```

Fichiers :
- `core.js` : moteur pur (géodésie Vincenty, rayon, machine à états d'alarme, dérive, exports) ;
- `app.js` : interface, GPS, son, persistance ;
- `i18n.js` et `lang/*.js` : traductions (`lang/fr.js` est la référence ; une clé absente retombe
  sur le français) ;
- `memo.js` : fiches du mémo et schémas SVG ;
- `routeimport.js` : lecture des fichiers de route (GPX, KML/KMZ, RTZ) et simplification ;
- `sw.js` : cache hors ligne.

Les données restent dans le `localStorage` de l'appareil.
