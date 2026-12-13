# Weihnachtsgeschenke ohne Datenbank

Eine einzige Datei (`index.html`), läuft direkt auf GitHub Pages. Kein Firebase, kein Konto.

## Auf GitHub veröffentlichen
1. Neues Repository anlegen und `index.html` hochladen.
2. Settings > Pages > Branch `main`, Ordner `/ (root)` > Save.
3. Die Seite liegt unter `https://<user>.github.io/<repo>/`.

## Ablauf
1. Seite ohne Zusatz öffnen: Namen (erste Zeile = Admin) und Budget eintragen, „Links erzeugen“. Jede Person bekommt einen eigenen Link, in dem Namen und Budget stecken. Deinen Admin-Link als Lesezeichen speichern.
2. Jeder trägt Ideen für die anderen ein und erzeugt seinen **Ideen-Code**. Den schickt er per WhatsApp an den Admin.
3. Admin fügt die Codes oben im Feld „Code erhalten?“ ein und erzeugt den **Abstimmungs-Code**. Der geht an alle.
4. Jeder fügt ihn ein, bewertet mit Sternen, erzeugt den **Bewertungs-Code** und schickt ihn an den Admin.
5. Admin fügt die Bewertungen ein und erzeugt den **Ergebnis-Code**. Der geht an alle, jeder fügt ihn ein und sieht die Favoriten der anderen. Das eigene Ergebnis bleibt verborgen.

## Hinweise
- Eingaben liegen im Browser (localStorage) des jeweiligen Geräts. Gerät und Browser nicht wechseln, bevor der Code verschickt ist.
- Die Codes sind komprimiert, aber nicht verschlüsselt. Die Ideen für eine Person sind im Code technisch enthalten und nur in der Ansicht ausgeblendet.
- Wer einen Link verliert, bekommt ihn im Admin-Bereich unter „Persönliche Links“ neu angezeigt.
