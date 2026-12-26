# POI Manager

Applicazione web/PWA per organizzare punti di interesse e viaggi, con mappa,
routing pedonale e automobilistico e modulo autonomo Trasporto pubblico
basato su Transitous. L'istanza del gestore è destinata all'uso personale.

## Configurazione

- Requisiti: PHP con mysqli, MySQL compatibile con lo schema e un browser moderno.
- Creare un database vuoto e importare `db.sql` (solo struttura, nessun record).
- Copiare `config.example.php` in `config.php`, impostare le credenziali locali
  e l'indirizzo di servizio per le notifiche. Non pubblicare `config.php`.
- Creare gli utenti iniziali mediante la procedura di amministrazione adatta
  alla propria installazione. Non sono incluse credenziali o password di esempio utilizzabili.
- Configurare il servizio PHP e la protezione HTTPS e accesso lato server
  prima di rendere un'istanza raggiungibile da Internet. Non esporre i file
  di configurazione, SQL o dati; verificare anche la protezione delle API.
- Per lo sviluppo locale: `npm run dev` (richiede PHP). Test Transitous:
  `npm test` con Node.js 24.

## Trasporto pubblico

Il servizio gratuito Transitous è destinato a progetti open source, non
commerciali e leggeri sulle risorse. Rispettare la sua
[politica d'uso](https://transitous.org/api/) e le
[FAQ](https://transitous.org/usage-faq/). Fonte dei dati:
[Transitous e fonti](https://transitous.org/sources/).
Dati cartografici © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
L'accesso alle API nel browser deve consentire un Referer identificabile; il
sito deve riportare un contatto del gestore. Per le installazioni proprie,
aggiornare il contatto pubblico del progetto e l'identificazione del client
in `transitous/config.js`, `index.html` e `src/app.js`.
Il servizio remoto non è concesso in licenza MIT: ha condizioni proprie.

## Licenza

Il codice originale del progetto è distribuito con licenza MIT (vedi
[LICENSE](LICENSE)). I dati e i componenti esterni mantengono le proprie
licenze. Sono richiamati via CDN Leaflet 1.9.4 (BSD-2-Clause),
Font Awesome 6.5.1 (licenze distinte per codice, font e icone) e Inter
(SIL Open Font License); vedere i rispettivi progetti:
[Leaflet](https://leafletjs.com/), [Font Awesome](https://fontawesome.com/license/free),
[Inter](https://rsms.me/inter/).

## Contatti

[Discussioni e segnalazioni del progetto](https://github.com/diesse63/POI/issues).
