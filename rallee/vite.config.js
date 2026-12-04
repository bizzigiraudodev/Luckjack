import { defineConfig } from 'vite';
// assetsInlineLimit alto: los modelos .glb quedan dentro del JS (el juego se publica como un solo archivo)
export default defineConfig({ base: './', server: { host: true }, build: { assetsInlineLimit: 4 * 1024 * 1024 } });
