<div align="center">

# Islet pour GNOME

**Une Dynamic Island née de l'horloge de GNOME.**
Libre, open source, légère, et intégrée au bureau comme si elle en faisait partie.

[![GNOME 46 à 51](https://img.shields.io/badge/GNOME-46%20%C3%A0%2051-4A86CF?logo=gnome&logoColor=white)](#installation)
[![Tests](https://github.com/timothe25/Islet-GNOME/actions/workflows/gnome-shell.yml/badge.svg)](https://github.com/timothe25/Islet-GNOME/actions/workflows/gnome-shell.yml)
[![Licence MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)
[![Dernière version](https://img.shields.io/github/v/release/timothe25/Islet-GNOME?label=version)](../../releases/latest)

![L'île ouverte : lecteur et semaine](docs/images/open-home.png)

[Fonctionnalités](#fonctionnalités) · [Installation](#installation) · [Utilisation](#utilisation) · [Réglages](#réglages) · [Confidentialité](#confidentialité) · [Développer](#développer)

</div>

---

Dans GNOME, l'heure vit dans une pastille au milieu de la barre du haut. Islet en fait une **Dynamic Island** : la pastille s'élargit pour la musique, le minuteur ou le volume, laisse tomber une bannière pour une notification ou un nouveau morceau, et s'ouvre d'un clic en un panneau complet. Quand rien ne se passe, c'est l'horloge de GNOME, intacte.

C'est le pendant Linux d'[Islet pour Mac](https://github.com/timothe25/Islet), sous forme d'**extension GNOME Shell** : pas d'application à lancer, pas de fenêtre, rien qui tourne en arrière-plan en dehors de GNOME.


## Fonctionnalités

### Autour de l'horloge

![Musique, minuteur, recharge](docs/images/compact.png)

| | |
|---|---|
| **Lecture en cours** | Pochette à gauche, égaliseur à droite. Fonctionne avec **tous les lecteurs MPRIS** : Spotify, Firefox, Chromium, VLC, Rhythmbox, Lollypop, Amberol… Faites défiler horizontalement sur l'île pour changer de morceau. |
| **Volume et luminosité** | Les touches du clavier affichent leur niveau dans l'île, à la place de la fenêtre au centre de l'écran. |
| **Recharge** | Le pourcentage s'affiche en vert au branchement. |
| **Minuteur** | Anneau de progression et compte à rebours, même écran verrouillé puis déverrouillé. |
| **Claude au travail** | L'île montre que Claude travaille, même fermée. |

### Bannières

![Bannières : Claude demande l'accord, casque connecté, capture, minuteur](docs/images/banners.png)

Notifications (à la place des bannières de GNOME, avec leur son ; « Ne pas déranger » et le plein écran sont respectés), nouveau morceau, casque ou enceinte Bluetooth connecté (avec sa batterie), capture d'écran enregistrée, minuteur terminé, batterie faible, réponse de Claude, et **demandes d'autorisation de Claude avec « Refuser » et « Autoriser »** directement dans la bannière. Un clic sur une bannière ouvre ce qu'elle annonce.

### L'île ouverte

| Accueil | Notes |
|---|---|
| ![Lecteur et semaine](docs/images/open-home.png) | ![Note avec liste de cases](docs/images/open-notes.png) |
| Lecteur complet (barre de progression déplaçable) et la semaine tirée des agendas de GNOME (Comptes en ligne) : flèches pour changer de semaine, un clic sur un jour affiche ses événements. | **Ctrl+Alt+N, depuis n'importe où**, ouvre une note prête à écrire. La première ligne devient le titre, `- ` lance une liste, `[] ` une liste de cases à cocher (un clic coche). Échap referme. |

| Croquis | Claude |
|---|---|
| ![Croquis](docs/images/open-sketch.png) | ![Claude demande l'autorisation de modifier un fichier](docs/images/open-claude.png) |
| Stylo dont l'épaisseur suit la vitesse du geste, surligneur, ligne, flèche, rectangle, ellipse (Maj pour contraindre), gomme, 7 couleurs, 3 épaisseurs, annuler / rétablir, copie de tout le dessin en PNG. | Claude répond, lit vos fichiers, cherche sur le web, et modifie ou exécute **après votre accord** dans l'île. Le menu à côté de la barre d'écriture choisit le modèle, la réflexion et les actions permises, et connecte ou déconnecte votre compte. Utilise [Claude Code](https://code.claude.com/docs) et votre compte Claude, sans clé API. |

| Notifications | Contrôles |
|---|---|
| ![Notifications](docs/images/open-notifications.png) | ![Contrôles](docs/images/open-controls.png) |
| La liste de GNOME en cartes : un clic ouvre, la croix retire. « Ne pas déranger » en un clic. | Volume, luminosité de l'écran et du clavier, style sombre, éclairage nocturne, et la **pipette** (aussi **Ctrl+Alt+C**) : formats HEX, RGB, HSL, un clic sur la couleur ou son code la copie, un clic sur une ancienne couleur la reprend. |

| Minuteur | Capture |
|---|---|
| ![Minuteur](docs/images/open-timer.png) | ![Capture](docs/images/open-capture.png) |
| Préréglages de 1 à 25 min, +1 min, pause. | Les outils de capture de GNOME en un clic (photo ou vidéo de l'écran, d'une fenêtre ou d'une zone), la dernière capture, et la même pipette que dans Contrôles. |

| Semaine suivante | Menu de Claude |
|---|---|
| ![Calendrier : une autre semaine, un jour choisi](docs/images/open-calendar.png) | ![Menu de Claude : modèle, réflexion, actions, compte](docs/images/open-claude-menu.png) |
| Les flèches changent de semaine ; le jour choisi est cerclé, aujourd'hui est plein. | Modèle, réflexion, actions permises, connexion et déconnexion, juste au-dessus de la barre d'écriture. |

Chaque bouton « Copier » confirme d'une coche verte animée.

**Thème clair**, couleur d'accent de GNOME ou de la pochette, trois tailles :

![Thème clair](docs/images/open-light.png)

### Liquid Glass

| Sombre | Clair |
|---|---|
| ![Liquid Glass, thème sombre](docs/images/glass-dark.png) | ![Liquid Glass, thème clair](docs/images/glass-light.png) |

Dans **Réglages → Apparence → Matière**, choisissez **Liquid Glass** : l'île ouverte et les bannières deviennent une plaque de verre posée sur ce qu'il y a derrière (fenêtres comprises).

- **Givre** : l'arrière-plan est flouté par le flou gaussien de GNOME, avec des couleurs plus vives.
- **Bord-lentille** : vers le bord, le verre courbe la lumière, l'arrière-plan glisse et grossit comme à travers une tranche épaisse, avec une légère dispersion des couleurs.
- **Lumière** : un reflet spéculaire court le long du bord et s'oriente vers le pointeur, avec un liseré lumineux et un bord opposé plus sombre pour la profondeur.
- **Forme** : calculée image par image dans un shader, le verre se déforme avec l'île à chaque ouverture, sans coins crénelés.
- L'île fermée reste noire, comme le logement d'une caméra.

![Bannière en Liquid Glass](docs/images/glass-banner.png)

## Installation

Il faut **GNOME 46 ou plus récent** (Ubuntu 24.04+, Fedora 40+, Debian 13+, Arch, openSUSE Tumbleweed…), en Wayland ou X11.

### En une commande

```bash
curl -fsSL https://raw.githubusercontent.com/timothe25/Islet-GNOME/main/install.sh | bash
```

Le script télécharge la dernière version, vérifie son empreinte SHA-256, l'installe pour votre compte (sans `sudo`) et l'active. Sous Wayland, **déconnectez-vous puis reconnectez-vous** : GNOME ne charge les nouvelles extensions qu'à l'ouverture de session.

### À la main

1. Téléchargez **`islet@timothe25.github.io.zip`** depuis la page [Releases](../../releases/latest).
2. Installez-le :
   ```bash
   gnome-extensions install --force islet@timothe25.github.io.zip
   ```
3. Déconnectez-vous puis reconnectez-vous, et activez Islet :
   ```bash
   gnome-extensions enable islet@timothe25.github.io
   ```
   ou dans l'application **Extensions**.

### Désinstaller

```bash
gnome-extensions uninstall islet@timothe25.github.io
```

Vos notes restent dans `~/.local/share/islet/` : supprimez ce dossier pour les effacer.

## Utilisation

| Geste | Effet |
|---|---|
| Clic sur l'horloge | Ouvre l'île |
| Clic droit sur l'horloge | Calendrier et notifications de GNOME, comme avant |
| Clic en dehors, ou Échap | Ferme l'île |
| Clic sur une bannière | Ouvre ce qu'elle annonce (la notification, la conversation, la capture…) |
| Défilement horizontal sur l'île | Morceau suivant / précédent |
| **Ctrl+Alt+N** (n'importe où) | Nouvelle note rapide |
| **Ctrl+Alt+C** (n'importe où) | Pipette : la couleur visée est copiée |
| Super+V | Calendrier de GNOME (inchangé) |

Les réglages s'ouvrent avec la roue dentée de l'île, ou dans l'application **Extensions**.

## Réglages

- **Général** : ce qu'ouvre un clic sur l'horloge (l'île ou le calendrier de GNOME), raccourcis, et le choix de remplacer ou non les fenêtres de volume et les bannières de GNOME.
- **Apparence** : matière (opaque ou **Liquid Glass**), style clair, sombre ou comme GNOME, couleur d'accent (pochette en cours, accent de GNOME ou une des 9 teintes), taille de l'île ouverte, animations (douces, standard, vives ; « Réduire les animations » de GNOME est respecté), ordre et visibilité des onglets.
- **Activités** : chaque activité s'active une par une.
- **Claude** : modèle (Opus 5.5, Sonnet 5.5, Haiku 5.5), profondeur des réponses, et ce que Claude peut faire sans demander.

| Général | Apparence |
|---|---|
| ![Réglages : général](docs/images/prefs-general.png) | ![Réglages : apparence](docs/images/prefs-appearance.png) |

## Confidentialité

- **Aucune télémétrie**, aucun compte, rien d'envoyé. Connexions réseau : les pochettes, depuis l'adresse fournie par le lecteur (mises en cache dans `~/.cache/islet`), et Claude quand vous l'utilisez.
- **Notifications** : Islet affiche celles de GNOME, sans les copier ni les garder.
- **Notes** enregistrées sur cet ordinateur uniquement (`~/.local/share/islet/notes.json`, lisible par vous seul).
- **Claude** : les demandes passent par Claude Code, avec votre compte ; Islet ne stocke ni identifiants ni conversations. Rien n'est modifié ni exécuté sans votre accord dans l'île (sauf si vous autorisez les modifications de fichiers dans les réglages ; les commandes demandent toujours).

## Islet pour Mac et pour GNOME

| | Mac | GNOME |
|---|---|---|
| Où | L'encoche de l'écran | La pastille de l'horloge |
| Lecteurs pris en charge | Tous (via un pont MediaRemote) | Tous (MPRIS) |
| Notifications | Lues via l'Accessibilité | Celles de GNOME, directement |
| Réponse aux notifications | Oui | Non (GNOME ne l'expose pas) |
| Étagère de fichiers | Oui | Non : GNOME Shell ne reçoit pas les glisser-déposer des fenêtres |
| Captures | Outils de macOS | Outils de GNOME |
| Mises à jour | Dans l'app | Relancez le script d'installation |

## Développer

```bash
git clone https://github.com/timothe25/Islet-GNOME.git
cd Islet-GNOME
./scripts/pack.sh                                  # → dist/
gnome-extensions install --force dist/islet@timothe25.github.io.zip
```

Pour tester sans quitter sa session, une session GNOME imbriquée : `dbus-run-session -- gnome-shell --devkit` (GNOME 49+) ou `--nested --wayland` (avant).

**Tests** : à chaque envoi, GitHub Actions démarre un vrai GNOME Shell sans écran (46, 48, 49, 50 et 51), active Islet en mode autotest, simule de vrais clics et frappes (ouvrir, fermer, clic droit, Ctrl+Alt+N, écrire, Échap), fait passer l'île par chaque état et enregistre une capture de chacun. Les captures de ce README en viennent. Voir [`tests/`](tests) et [`lib/selftest.js`](islet@timothe25.github.io/lib/selftest.js).

```
islet@timothe25.github.io/
├── extension.js       Point d'entrée (enable / disable)
├── prefs.js           Réglages (libadwaita)
├── lib/
│   ├── island.js      L'île : formes, ressorts, états, saisie
│   ├── controller.js  Ce qui s'affiche quand (activités, bannières, onglets)
│   ├── spring.js      Animations à ressort sur l'horloge de Clutter
│   ├── media.js       MPRIS        ├── system.js  OSD, batterie, Bluetooth, bannières
│   ├── claude.js      Claude Code  ├── timer.js / notesStore.js / colorPicker.js
│   └── tabs/          Accueil, Notifications, Notes, Contrôles, Claude, Minuteur, Capture
├── schemas/           Réglages (GSettings)
└── stylesheet.css
```

**Sobriété** : tout fonctionne par événements (D-Bus, signaux de GNOME). L'égaliseur et les transitions tournent sur l'horloge du compositeur, la position du morceau n'est rafraîchie que quand l'île est ouverte, et les notes s'écrivent sur disque un instant après la dernière frappe.

## Licence

[MIT](LICENSE) © 2026 Timothé Magnani. Inspiré par la Dynamic Island d'iOS. Projet indépendant, sans lien avec Apple ni avec le projet GNOME.
