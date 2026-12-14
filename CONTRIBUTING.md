# Contribuer à Islet pour GNOME

Merci de votre intérêt ! Islet pour GNOME est une extension GNOME Shell écrite en JavaScript (GJS, modules ES).

## Avant de commencer

- Pour un bug, ouvrez un ticket avec votre version de GNOME (`gnome-shell --version`), votre distribution, et ce que dit le journal : `journalctl -f -o cat /usr/bin/gnome-shell`.
- Pour une nouvelle fonction, ouvrez d'abord un ticket pour en discuter.

## Développer

```bash
git clone https://github.com/timothe25/Islet-GNOME.git
cd Islet-GNOME
./scripts/pack.sh
gnome-extensions install --force dist/islet@timothe25.github.io.zip
```

Pour tester sans quitter votre session : `dbus-run-session -- gnome-shell --devkit` (GNOME 49 et plus) ou `dbus-run-session -- gnome-shell --nested --wayland` (avant).

## Règles

- Compatible de GNOME 46 à 51 : vérifiez les API dans les sources de GNOME Shell pour chaque version touchée.
- Tout ce qui est créé dans `enable()` est détruit dans `disable()` : signaux, minuteurs (`GLib.timeout_add`), acteurs, injections.
- Pas d'entrée/sortie synchrone dans le processus du shell en dehors de l'arrêt.
- Les textes affichés passent par `_()` ; la traduction française est dans `po/fr.po`.
- `npx eslint@9 .` doit passer.

## Tests

Chaque envoi lance l'intégration continue : un GNOME Shell sans écran pour chaque version (46, 48, 49, 50, 51) fait tourner l'île en mode autotest (`lib/selftest.js`) avec de vrais clics et frappes, et enregistre une capture de chaque état (artefacts `shots-gnome-*`). Ajoutez un test pour chaque correction.

## Publier une version

1. Mettre à jour `version-name` dans `metadata.json` et `CHANGELOG.md`.
2. `git tag -a vX.Y.Z -m "Islet pour GNOME X.Y.Z" && git push origin vX.Y.Z`
3. La publication est construite et mise en ligne automatiquement.
