# Journal des modifications

## 1.1.1 – 2026-12-14

- **Liquid Glass « ne fonctionnait pas » après une mise à jour** : GNOME garde l'ancienne version de l'extension en mémoire jusqu'à la reconnexion, alors que la fenêtre des réglages charge déjà la nouvelle. Le menu proposait donc Liquid Glass à une version qui ne le connaissait pas, et le script d'installation annonçait à tort « installé et activé ».
  - Le script d'installation reconnaît une mise à jour (« Islet est mis à jour (1.0.3 → 1.1.1) ») et demande de se déconnecter puis se reconnecter.
  - Les réglages affichent un bandeau quand la version installée n'est pas celle qui tourne.
  - Les tests activent Liquid Glass depuis un autre processus, comme le fait la fenêtre des réglages.

## 1.1.0 – 2026-12-14

- **Liquid Glass** (Réglages → Apparence → Matière) : l'île ouverte et les bannières deviennent une plaque de verre sur ce qu'il y a derrière, fenêtres comprises. Givre par le flou gaussien de GNOME, bord-lentille qui courbe et grossit l'arrière-plan avec une légère dispersion des couleurs, reflet spéculaire qui s'oriente vers le pointeur, liseré lumineux, forme calculée dans un shader et déformée image par image avec l'île. GNOME 46 à 51.
- **Lecteur** : à l'ouverture de l'île, le titre, la durée et la position sont relus auprès du lecteur. Certains lecteurs (navigateurs notamment) n'annoncent pas toujours le changement de morceau, d'où des durées fausses ; les durées invalides (flux en direct) affichent « –:–– ».

## 1.0.3 – 2026-12-14

- **Dépôt en français** : README, journal des modifications, notes de version, script d'installation, modèles de tickets et guide de contribution.
- **Menu de Claude** collé à la barre d'écriture, même sans conversation.
- **Pipette** : le code couleur a plus de place (les codes RGB et HSL ne sont plus coupés).

## 1.0.2 – 2026-12-14

- **Animations plus fluides** : ressorts amortis qui se posent sans le moindre tremblement, cadencés sur l'horloge d'affichage ; le contenu reste exactement en place pendant que l'île change de forme (vérifié image par image dans les tests) ; survol plus doux, et la sortie du pointeur est confirmée un instant plus tard pour que le bord ne clignote plus.
- **Plus d'ombre sur le fond d'écran** une fois l'île fermée.
- **Pipette** dans l'onglet Capture identique à celle de Contrôles : formats HEX / RGB / HSL (partagés), un clic sur la couleur ou son code la copie, et l'historique fonctionne (un clic rend la couleur courante et la copie).
- **Confirmation de copie** : chaque bouton « Copier » affiche une coche verte animée.
- **Copie d'un croquis** : tout le dessin, même ce qui dépasse sous la page visible.
- **Menu de Claude** près de la barre d'écriture : modèle, réflexion, actions, connexion et déconnexion.
- **Calendrier** : flèches pour changer de semaine, un clic sur un jour affiche ses événements, retour à aujourd'hui d'un clic sur la date.
- **Égaliseur** : les barres ne se figent plus pendant la musique.

## 1.0.1 – 2026-12-14

- **La pipette ne bloque plus le bureau** (GNOME 50 et plus) : elle utilise désormais le sélecteur de couleur de GNOME, avec sa loupe.
- **Les commandes du lecteur fonctionnent** : à l'ouverture de l'île, l'onglet précédent restait par-dessus le nouveau et captait les clics (lecture, suivant, minuteur…).
- **Position du morceau** : plus de valeurs aléatoires avant la première réponse du lecteur.
- **Croquis** : le pinceau ne remplit plus la page, et ses trois tailles fonctionnent.
- **Survol** : l'île gonfle doucement, l'île au repos apparaît en pastille noire autour de l'heure, et le pointeur devient une main. La forme est dessinée par une couche à part : les animations ne recalculent plus tout le contenu à chaque image.
- **Calendrier** : la pastille du jour est ronde et centrée.
- GNOME 46 à 49 : le curseur « main » utilise le nom que connaît chaque version (un nom inconnu fait planter GNOME Shell).
- Tests : un vrai lecteur MPRIS dans l'intégration continue, et de vrais clics sur lecture, suivant, minuteur, taille du pinceau, dessin et pipette.

## 1.0.0 – 2026-12-14

Première version d'Islet pour GNOME, le pendant Linux d'[Islet pour Mac](https://github.com/timothe25/Islet).

- L'île vit dans l'horloge de GNOME : invisible quand rien ne se passe, pastille noire autour de l'heure pour les activités, bannières en dessous, et panneau complet au clic. Le clic droit garde le calendrier de GNOME.
- Autour de l'horloge : lecture en cours (tous les lecteurs MPRIS), volume et luminosité à la place de la fenêtre de GNOME, recharge, minuteur, Claude au travail.
- Bannières : notifications à la place de celles de GNOME (« Ne pas déranger » et plein écran respectés, les critiques gardent la bannière de GNOME), nouveau morceau, appareils Bluetooth avec leur batterie, captures et vidéos, minuteur terminé, batterie faible, réponses et demandes d'autorisation de Claude (« Refuser » / « Autoriser » dans la bannière).
- Onglets : Accueil (lecteur et semaine tirée des agendas de GNOME), Notifications, Notes (titre, listes, cases à cocher ; croquis avec stylo, surligneur, formes et gomme ; Ctrl+Alt+N depuis n'importe où), Contrôles (volume, luminosité de l'écran et du clavier, style sombre, éclairage nocturne, pipette avec Ctrl+Alt+C), Claude (via Claude Code et votre compte Claude, actions après accord), Minuteur, Capture.
- Suit le style clair/sombre et la couleur d'accent de GNOME, ou la couleur de la pochette. Trois tailles, trois rythmes d'animation, « Réduire les animations » respecté.
- Réglages dans le style de GNOME (libadwaita). Français et anglais.
- GNOME 46 à 51, Wayland et X11. Chaque version est testée automatiquement : un GNOME Shell sans écran fait tourner l'île avec de vrais clics et frappes, ouvre la fenêtre des réglages et enregistre une capture de chaque état.
