# jellyfin tv skin

My own skin for my Jellyfin server. It's not a general theme - the css and js are written against my setup (the File Transformation plugin and the other plugins I run on this server), so it won't port cleanly to a stock install.

- `jellyfin-skin.css` - the stylesheet. Installed as the server's custom css (Dashboard > General > Branding > Custom CSS, or the `<CustomCss>` element in `config/config/branding.xml`).
- `jellyfin-inject.js` - injected into `/web/index.html` by the File Transformation plugin (the `<script>` block in `Jellyfin.Plugin.FileTransformation.xml`). Adds the hero header, the back button and the flat video wall on youtube channel pages.

After changing either one, clear the browser cache / service worker and reload.
