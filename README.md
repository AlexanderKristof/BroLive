# BroLive

Twitch-szerű képernyő-stream a haveroknak, böngészőből, felbontás-limit nélkül.

## Hogy működik?

- **WebRTC P2P**: a streamer gépe közvetlenül küldi a videót minden nézőnek. Nincs köztes szerver, ami lekorlátozná a minőséget, és nincs mit fizetni.
- **A terhelés a streameré**: minden néző külön kódolt streamet kap, tehát a feltöltés ≈ *bitráta × nézők száma* (pl. 15 Mbps × 4 haver = 60 Mbps feltöltés).
- **Jelzés (signaling)**: a PeerJS ingyenes nyilvános szerverét használja csak arra, hogy a gépek megtalálják egymást. A videó nem megy rajta keresztül.
- **GitHub Pages**: az oldal sima statikus HTML/JS, így ingyen hostolható.

## Funkciók

- Natív felbontás (akár 4K), 30/60/120/144 FPS, 4–80 Mbps bitráta nézőnként
- Videókártyás kódolás (H.264 / AV1), hogy a 60+ FPS ne a processzoron múljon
- Hang: teljes rendszerhang, vagy egy választott hangeszköz (pl. VB-Cable, csak a játék hangja), sztereó, 256 kbps
- „Játék” mód (FPS-t tartja) vagy „Szöveg” mód (élességet tartja)
- Bitráta/FPS élőben állítható
- Chat, emoji reakciók (spam elleni fékkel), nézőlista, élő statisztika (felbontás, fps, Mbps, ping)
- Gyors beállítások (játék, film, böngésző, asztal), magyarázat minden beállításhoz, sötét/világos téma
- Stream cím és időzítő; a nézők belépés előtt is látják, mi megy
- Jelszavas szoba, szoba lezárása, néző kirúgása
- Webkamera vagy a telefon kamerája (QR kóddal csatlakoztatva) kis ablakban, felvétel a saját gépre (MP4/WebM), képernyőkép (PNG)
- Társ-streamelés: a nézők is megoszthatják a képernyőjüket, egymás mellett is nézhető
- Továbbadás sok nézőhöz: a nézők egy része egy másik nézőtől kapja a képet
- Hangjelzés új üzenetnél, belépésnél
- Szünet / privát mód (B): a nézők „Mindjárt jövök” képet látnak, hang nélkül
- Klip (C): a legutóbbi kb. 30 mp mentése videóként, a nézőknél is
- Állandó szoba link, amit előre el lehet küldeni; a korán érkezők várószobában várnak, és maguktól belépnek
- Automatikus újracsatlakozás: net-kiesés után a néző magától visszalép, és ha a streamer újratölti az oldalt, a nézők megvárják (15 percig)
- Chat: időbélyeg, @név kiemelés külön hanggal, a streamer üzenetei más színnel, kattintható linkek
- Kimenő hangerő csúszka: a streamer élőben állítja, milyen hangosan megy ki a játék hangja (0–200%)
- Kapcsolat-jelző a nézőlistában (zöld / sárga / piros pötty, ping és csomagvesztés alapján)
- Nem zavarható mód (🌙 vagy N): nincs hangjelzés és repkedő emoji
- Hangerő streamenként, ha többen streamelnek (egyszerre több is szólhat)
- Gyorsbillentyű-lista (? billentyű)
- Chat némítás: valaki üzenetei, képei, emojijai csak nálad rejtve
- Lassú chat (5 / 10 / 30 mp)
- AFK-jelző: 💤, ha egy néző lapja 2 perce a háttérben van
- Képkocka küldése a chatbe, kattintásra nagyítva
- Összefoglaló a stream végén (időtartam, nézők, üzenetek, reakciók, klipek)
- Nagyítás a nézőnél (Ctrl + görgő / két ujj, húzható, 0 = vissza)
- Korábbi szobák a kezdőlapon, élő jelzéssel; böngészőértesítés, ha valaki élő lesz
- Chat parancsok: /dobás, /érme, /választ (a streamer gépe sorsol)
- Automatikus minőség: a bitráta a nézők csomagvesztése alapján csökken és nő vissza
- Belehallgatás: a streamer hallja, mi megy ki a nézőknek
- Telefon távirányítónak (QR kóddal): chat, nézők, szünet, klip, kamera
- Kamera helye, mérete, formája állítható; késleltetésnél a kamera is késik
- Minőség nézőnként: ki-ki kérhet kisebb bitrátát
- Saját előnézet kikapcsolása (kisebb terhelés)
- Képforrás: képernyő / ablak, vagy OBS virtuális kamera (simább, ha a böngésző felvétele laggol)
- Statisztikában a valódi felvételi FPS és a kódolási idő
- Gyors forrásváltás és képvágás stream közben
- Késleltetés stream snipe ellen: 5 mp-től 15 percig (kép és hang együtt), indulás előtt „Indul … múlva” kártya
- Egyszer használatos meghívó linkek, „csak meghívóval” mód
- Feltöltés mérése a kezdőlapon (hány néző fér bele)
- Nézőknél: alacsony késés mód, hangkiegyenlítés, fényerő / kontraszt / élesítés
- Telefonról is nézhető (streamelni csak gépről lehet)
- NAT/tűzfal: beépített ingyenes PeerJS TURN, plusz saját TURN szerver megadható

## Kirakás GitHub Pages-re

1. Csinálj egy új repót a GitHubon (pl. `brolive`).
2. Töltsd fel a fájlokat (`index.html`, `app.js`, `style.css`, `README.md`): a repó oldalán **Add file → Upload files**, húzd be őket, **Commit changes**.
   (Vagy git-tel: `git init -b main`, `git add .`, `git commit -m init`, `git remote add origin https://github.com/<felhasznalonev>/brolive.git`, `git push -u origin main`.)
3. A repóban: **Settings → Pages → Source: Deploy from a branch → `main` / `(root)` → Save**.
4. Kb. 1 perc múlva elérhető: `https://<felhasznalonev>.github.io/brolive/`

## Használat

- **Streamer**: megnyitja az oldalt → beállítja a minőséget → *Stream indítása* → kiválasztja a képernyőt → elküldi a linket.
- **Néző**: megnyitja a linket → beírja a nevét → *Belépés*.

## Csak a játék hangja (mint OBS-ben)

A „Teljes rendszerhang” mindent elküld, amit hallasz, a hangcsevegőben beszélő haverokat is, ezért hallják vissza magukat. Böngészőből egy program hangját nem lehet külön elkapni, ezért van egy kis segédprogram:

1. Töltsd le a **BroLiveAudio.exe**-t (az oldalon a Hang → „Csak egy program hangja” választásnál ott a link), és indítsd el. Telepíteni nem kell, csak fusson, amíg streamelsz. Ha a Windows SmartScreen rákérdez: „További információ” → „Futtatás mindenképp”.
2. Indítsd el a játékot.
3. BroLive-ban: Hang → **🎮 Csak egy program hangja** → válaszd ki a listából a játékot (⟳ frissíti a listát).
4. Ha a böngésző engedélyt kér a gépen futó alkalmazások elérésére, engedélyezd.

A segédprogram ugyanazt a Windows funkciót használja, mint az OBS „Alkalmazás hangrögzítés”, csak a 127.0.0.1-en érhető el, és csak a BroLive oldal csatlakozhat hozzá. A forráskód a `helper/` mappában van, a `helper/build.bat` újrafordítja.

### Másik megoldás: VB-Cable

1. Telepítsd a VB-Audio Virtual Cable-t (vb-audio.com/Cable), indítsd újra a gépet.
2. Gépház → Rendszer → Hang → Hangerőkeverő: a játék kimenete legyen **CABLE Input**.
3. Hogy te is halld: Hangbeállítások → Felvétel → **CABLE Output** → Tulajdonságok → Figyelés → „Az eszköz figyelése”, lejátszás a fejhallgatódon.
4. BroLive-ban: Hang → Hangeszköz választása… → **CABLE Output**.

## Ha kevés az FPS

Stream közben a bal felső statisztika minden nézőnél mutatja, mi a szűk keresztmetszet:
- `limit: processzor`: válts H.264-re vagy AV1-re (videókártyás kódolás), vagy csökkentsd a felbontást.
- `limit: sávszélesség`: a te feltöltésed vagy a néző letöltése kevés, vegyél lejjebb a bitrátán.

## Korlátok

- Chrome vagy Edge ajánlott (a rendszerhang csak ott megy, Firefoxban nincs).
- Ha valakinél nagyon szigorú a NAT/tűzfal (pl. egyes mobilnetek, céges hálózat), a beépített ingyenes PeerJS TURN szerver segít. Ez lassabb is lehet, és nincs garancia rá; ha nem elég, a haladó beállításokban saját TURN szerver adható meg (pl. ingyenes fiók a metered.ca-n). A nézők is megkapják ezt a beállítást.
- Sok nézőnél a streamer feltöltése és CPU/GPU-ja a szűk keresztmetszet – ez szándékos, mert így nincs középső szerver.
