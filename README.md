# BroLive

Twitch-szerű képernyő-stream a haveroknak, böngészőből, felbontás-limit nélkül.

## Hogy működik?

- **WebRTC P2P**: a streamer gépe közvetlenül küldi a videót minden nézőnek. Nincs köztes szerver, ami lekorlátozná a minőséget, és nincs mit fizetni.
- **A terhelés a streameré**: minden néző külön kódolt streamet kap, tehát a feltöltés ≈ *bitráta × nézők száma* (pl. 15 Mbps × 4 haver = 60 Mbps feltöltés).
- **Jelzés (signaling)**: a PeerJS ingyenes nyilvános szerverét használja csak arra, hogy a gépek megtalálják egymást. A videó nem megy rajta keresztül.
- **GitHub Pages**: az oldal sima statikus HTML/JS, így ingyen hostolható.

## Funkciók

- Natív felbontás (akár 4K), 30/60/120/144 FPS, 4–80 Mbps bitráta nézőnként
- Rendszerhang megosztása (Chrome/Edge Windows-on)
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

## Korlátok

- Chrome vagy Edge ajánlott (a rendszerhang csak ott megy, Firefoxban nincs).
- Ha valakinél nagyon szigorú a NAT/tűzfal (pl. egyes mobilnetek, céges hálózat), a közvetlen kapcsolat nem jön létre. Ehhez TURN szerver kellene, ami viszont már pénzbe kerül / saját szerver.
- Sok nézőnél a streamer feltöltése és CPU/GPU-ja a szűk keresztmetszet – ez szándékos, mert így nincs középső szerver.
