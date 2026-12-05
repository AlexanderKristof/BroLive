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
- Chat, nézőlista, élő statisztika (felbontás, fps, Mbps, ping)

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
- Ha valakinél nagyon szigorú a NAT/tűzfal (pl. egyes mobilnetek, céges hálózat), a közvetlen kapcsolat nem jön létre. Ehhez TURN szerver kellene, ami viszont már pénzbe kerül / saját szerver.
- Sok nézőnél a streamer feltöltése és CPU/GPU-ja a szűk keresztmetszet – ez szándékos, mert így nincs középső szerver.
