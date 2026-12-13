# Geschenke-Runde

Kostenlose Web-App ohne Login: Eine Gruppe sammelt Geschenkideen für die anderen, bewertet sie mit einem Punktesystem und bekommt für jede Person den Favoriten.

## Ablauf in der App
1. **Startseite:** Anlass, Anzahl Teilnehmer, Budget, Ende der Ideenphase und Zieldatum eingeben. Jeder Teilnehmer bekommt einen eigenen, unratbaren Link.
2. **Ideenphase:** Jeder trägt Ideen für die anderen ein und sieht, was die anderen für die anderen vorgeschlagen haben. Ideen für die eigene Person sieht man nie.
3. **Bewertung:** Pro beschenkter Person verteilt jeder genau 10 Punkte auf die Ideen. Einmalig und endgültig. Eigene Ideen sind nicht bewertbar. Die Summen pro Idee sind live sichtbar, einzelne Stimmen nie.
4. **Ergebnis:** Sobald alle bewertet haben oder das Zieldatum erreicht ist, gibt es nur noch das Ergebnis. Beschenkte sehen ihr eigenes Ergebnis nicht (abschaltbar).

Der Organisator (Teilnehmer 1) sieht auf seiner Seite alle Links, wer schon Ideen und Bewertungen abgegeben hat (nicht welche), kann Termine ändern und Phasen vorzeitig beenden.

## Aufbau
| Teil | Datei | Aufgabe |
|---|---|---|
| Frontend | `index.html`, `app.js`, `style.css`, `config.js` | statisch, ohne Build |
| API | `api/` (Azure Functions, Node 20) | Phasen, Rechte, Punkte, alle Regeln |
| Speicher | Azure Cosmos DB (Free Tier) | ein Dokument pro Runde |
| lokal | `dev-server.js` | Frontend und API mit Dateispeicher |

Warum eine API? Auf GitHub Pages läuft nur statischer Inhalt. Damit mehrere Geräte dieselben Daten sehen und der Server Ideen für die eigene Person und fremde Einzelstimmen wirklich zurückhält, braucht es einen kleinen Server.

## Lokal ausprobieren
```
node dev-server.js        # http://localhost:8080
node --test test/api.test.js         # API-Tests
```
Node 18 oder neuer, keine Abhängigkeiten nötig. Daten liegen in `.data/`.

## Variante A: alles in Azure (empfohlen)
Azure Static Web Apps (Free) liefert Frontend und API zusammen aus.

1. **Cosmos DB anlegen:** Azure-Portal > „Azure Cosmos DB“ > API „NoSQL“ > **Apply Free Tier Discount** aktivieren. Danach im Data Explorer eine Datenbank `geschenke` und einen Container `events` mit Partitionsschlüssel `/id` anlegen. Unter Settings des Containers **Time to Live** auf „On (no default)“ stellen. Unter „Keys“ die **Primary Connection String** kopieren.
2. **Static Web App anlegen:** Portal > „Static Web Apps“ > Plan **Free** > Quelle GitHub, Repository `thewald-git/weihnachtsgeschenke`, Branch wählen. Build-Voreinstellung „Custom“: App location `/`, Api location `api`, Output location leer lassen. Azure legt die GitHub-Action selbst an.
3. **Verbindung setzen:** In der Static Web App unter „Environment variables“ den Eintrag `COSMOS_CONNECTION_STRING` mit dem kopierten Wert anlegen (optional `COSMOS_DB`, `COSMOS_CONTAINER`, falls andere Namen).
4. Adresse der Static Web App öffnen, fertig. `config.js` bleibt unverändert.

## Variante B: Frontend auf GitHub Pages, API in Azure
1. Cosmos DB wie oben anlegen.
2. Azure-Portal > „Function App“ > Plan **Flex Consumption** oder **Consumption**, Runtime Node.js 20. Unter „Environment variables“ `COSMOS_CONNECTION_STRING` setzen.
3. Den Ordner `api/` dort veröffentlichen (z. B. VS Code mit der Azure-Functions-Erweiterung oder `func azure functionapp publish <name>` im Ordner `api`). Unter „CORS“ die Adresse deiner GitHub-Pages-Seite oder `*` eintragen.
4. In `config.js` die Adresse der Function App eintragen: `API_BASE: "https://<name>.azurewebsites.net"`.
5. GitHub Pages wie gewohnt aus dem Branch aktivieren.

## Datenschutz und Grenzen
- Zugang nur über die persönlichen Links. Wer einen Link hat, ist diese Person. Links nicht weiterleiten.
- Daten werden 120 Tage nach der letzten Änderung automatisch gelöscht (TTL).
- Die Live-Summen verraten bei genauem Hinsehen Einzelstimmen, zum Beispiel wenn man nur bei einer Person eine Änderung beobachtet. Für eine Familie unkritisch, für anonyme Wahlen nicht gedacht.
- Es gibt keine Ratenbegrenzung. Für den privaten Gebrauch genügt das, öffentlich beworben sollte man eine ergänzen.
- „Echtzeit“ ist Abfragen alle 4 bis 8 Sekunden. Keine WebSockets nötig, läuft im Free Tier.
