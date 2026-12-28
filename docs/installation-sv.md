# Installera Homey Lab

Homey Lab körs på en dator i hemmet. Börja i demoläge. Webbläsaren ansluter bara till Homey Lab. Det är servern som hämtar observationer från Homey Pro.

## Docker Compose

Installera Docker Engine med Compose v2 eller Docker Desktop. Öppna en terminal i projektmappen där `docker-compose.yml` ligger. Kör följande kommando.

```sh
docker compose up -d --build
```

Öppna [http://127.0.0.1:3000](http://127.0.0.1:3000) på samma dator. Första bygget hämtar Node och npm-paketen. Servern skapar databasen vid första start. I demoläget visas etiketten **Demoläge** och syntetiska värden. Du kan köra analyser och simuleringar direkt.

Standardporten är enbart tillgänglig på värddatorn. För en NAS, Raspberry Pi eller Linux-VM i Proxmox kan du använda en SSH-tunnel från din egen dator. Ersätt användarnamn och värdnamn i kommandot.

```sh
ssh -N -L 3000:127.0.0.1:3000 användare@server
```

Besök därefter samma lokala adress. Om flera användare behöver tillgång, aktivera lösenord och använd en betrodd HTTPS-proxy på värddatorn. Proxyn behöver stödja strömmande svar utan buffring för sökvägar som slutar på `/stream`. Sätt `SECURE_COOKIE=true` endast vid HTTPS. Öppna inte porten mot internet.

## Anslut Homey Pro

1. Använd en Homey Pro med lokal Web API-åtkomst och stöd för personliga API-nycklar. Skapa en separat nyckel i Homey Web App. Ge enbart läsbehörigheter.
2. Enhetsläsning kräver `homey.device.readonly`. Lägg vid behov till `homey.flow.readonly`, `homey.logic.readonly`, `homey.zone.readonly`, `homey.app.readonly` och `homey.insights.readonly`. Se [kompatibilitetsmatrisen](../COMPATIBILITY.md) för begränsningar.
3. Kopiera `.env.example` till `.env` i projektmappen. På Linux och macOS kan du använda `cp .env.example .env` och `chmod 600 .env`. I PowerShell kan du använda `Copy-Item .env.example .env`. Begränsa filåtkomsten till serverkontot.
4. Sätt `LAB_PASSWORD` till ett eget långt lösenord med minst 12 tecken. Sätt `HOMEY_ADDRESS` till den adress som **servern** når, exempelvis `https://homey.example.local` eller `http://192.168.1.50`. Använd inga sökvägar eller inloggningsuppgifter i adressen. Föredra HTTPS med giltigt certifikat. HTTP överför nyckeln okrypterat i hemnätet.
5. Sätt `HOMEY_TOKEN` till nyckeln i filen. Använd enkla citattecken runt värden med specialtecken i Compose. Dela aldrig filen eller resultatet av `docker compose config`. Använd inte Vite-variabler för hemligheter.
6. Kör `docker compose up -d --build` igen. Logga in och välj **Homey Pro · skrivskyddad** i miljömenyn. Insamlingen startar på servern när båda Homey-inställningarna finns, även om en webbläsare visar demo.
7. Kontrollera **Integrationer** och **Systemhälsa**. Jämför namn och antal i **Enheter**, **Variabler** och **Flow-utforskare** med Homey. Leta efter ett naturligt sensorvärde i **Livemonitor**. Verifiera tidsstämpeln i **Händelsetidslinje**. Vid behov kan du öppna en enhet och välja **Insights** bredvid en egenskap.

**Ingen styrning är aktiverad.** Homey Lab ändrar inga enheter eller Flows. En markerad simulering eller ett skuggexperiment körs bara mot lokala värden. Om du vill stoppa insamlingen, ta bort både adress och nyckel och återskapa containern. Att byta till demo i webbläsaren stoppar inte serverns insamling.

## Utan Docker

Installera Node.js 24.14 eller senare i 24-serien. Kör `npm ci`, `npm run build` och `npm start` i projektmappen. Servern använder samma `.env`. Standardplatsen för databaserna är `data/`. Om du vill ha automatisk återstart behöver du konfigurera en lokal tjänst.

## Drift och felsökning

- **Servern svarar inte.** Kör `docker compose ps`, `docker compose logs --tail 60 homey-lab` och kontrollera [hälsokontrollen](http://127.0.0.1:3000/healthz). Kontrollera om port 3000 redan används.
- **Ingen anslutning.** Kontrollera att Homey och servern kan nå varandra. Vissa containrar kan inte slå upp `.local`. Prova då en aktuell LAN-adress eller lokal DNS. Stäng inte av certifikatkontroll. Servern försöker ansluta igen automatiskt.
- **Unauthorized eller forbidden.** Kontrollera nyckel och läsbehörigheter. Vid `partial` kan delar av inventariet saknas. Ett saknat objekt kan bero på en behörighet. Vid `snapshot_only` saknas en fungerande händelseström.
- **Inloggningen fastnar.** Kontrollera om `SECURE_COOKIE` är aktiverat på en HTTP-adress. Sessionen försvinner vid omstart och efter tolv timmar.
- **Saknade värden.** Streck och luckor betyder okänt. Lokal historik börjar vid anslutning. Insights kan ge aggregerade värden, men visar inte exakt vilken Flow som utförde något.
- **Lagring.** Under **Inställningar** kan du ändra lagringstiden från 90 dagar. Gamla händelser och tillstånd rensas varje timme. Bokmärken och incidentfönster skyddas. Konfigurationsversioner och anteckningar ligger kvar. Säkerhetskopiera före större uppgraderingar.
- **Säkerhetskopia.** Stoppa först tjänsten med `docker compose stop`. Kopiera hela volymen `local-data` med ditt systems volymverktyg, inklusive eventuella WAL- och SHM-filer. Med Node kopierar du hela datamappen efter avstängning. Starta igen med `docker compose start`. Använd inte `docker compose down -v` om du vill behålla datan. Konfigurationsfiler från versionsvyn räcker inte för att återställa Homey Pro.
