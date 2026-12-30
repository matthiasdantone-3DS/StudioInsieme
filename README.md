# Studio Insieme

**Sito online:** https://matthiasdantone-3ds.github.io/StudioInsieme/

Stanza di studio online con gli amici. Timer condiviso, telefono da parte, classifica di chi resta concentrato più a lungo.

Progetto per Matthias Dantone, studente del terzo anno dell'Istituto Tecnico Buonarroti di Trento.

## Funzioni

- Creare una stanza con un codice breve e un link da condividere, oppure entrare in una stanza esistente.
- Timer di studio condiviso: tutti vedono lo stesso conto alla rovescia (25 o 50 minuti). Chi resta concentrato senza uscire dalla pagina accumula minuti.
- Classifica della stanza in tempo reale: nome scelto, minuti concentrati, sessioni finite, posto in classifica.
- Rilevamento delle uscite: se la pagina perde il focus o viene nascosta, la persona viene segnata come "distratto" e quel tempo non conta.
- Riepilogo a fine sessione: i tuoi minuti, i minuti del gruppo, chi ha vinto la sessione.
- Dati salvati solo sul dispositivo (localStorage). Nessun account, nessuna chiave, nessun server a pagamento.

## Cosa funziona sullo stesso dispositivo

Sul **stesso dispositivo** e stesso browser, la sincronizzazione è immediata tramite `BroadcastChannel`, anche offline. Apri due schede sullo stesso browser e funziona senza rete.

## Cosa serve per dispositivi diversi

Tra **dispositivi diversi** (telefono e computer di amici diversi) la sincronizzazione usa un servizio pubblico gratuito senza chiave: un broker MQTT pubblico (`wss://broker.emqx.io:8084/mqtt`). Serve connessione internet. Non c'è nessun server da pagare e nessuna chiave nel codice. Il broker è un servizio pubblico condiviso: non è garantito al 100%, ma è gratuito.

## Sicurezza e privacy

- Nessun dato personale raccolto oltre al nome scelto dalla persona.
- Nessuna chiave o segreto nel codice del browser.
- I dati (nome, minuti, sessioni, storico) restano solo sul dispositivo (localStorage).
- Nessun account, nessuna registrazione.

## Come usare

1. Apri il sito.
2. Scegli un nome.
3. Crea una stanza oppure inserisci un codice/link.
4. Condividi il link con gli amici.
5. Avvia una sessione da 25 o 50 minuti.
6. Resta sulla pagina e concentrato: uscire o cambiare scheda ferma il tuo accumulo di minuti.
7. A fine sessione vedi il riepilogo.

## Limiti noti

- Il broker MQTT pubblico è un servizio condiviso: può essere lento o temporaneamente non disponibile. In quel caso funziona solo la sincronizzazione sullo stesso dispositivo.
- I dati non sono sincronizzati tra dispositivi: la classifica si aggiorna in tempo reale durante la sessione, ma lo storico personale resta solo sul tuo dispositivo.
- Nessuna autenticazione: chiunque con il link può entrare nella stanza.

## Tecnologie

HTML, CSS, JavaScript (vanilla). Libreria MQTT.js caricata da CDN (senza chiave).
