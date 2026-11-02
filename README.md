# @hyxf/xbin

A lightweight TypeScript static file server for serving a built site from a local directory.

## Installation

```bash
npm install @hyxf/xbin
```

## Usage

```typescript
import { startServer } from '@hyxf/xbin'

startServer({
    name: 'My Site',
    description: 'Local static site server',
    distDir: './dist',
})
```

The directory must contain `index.html`. The server listens on `127.0.0.1:3000` by default; use `--port` and `--host` to override these settings, or `--no-open` to skip opening a browser. Set `--port 0` to let the operating system choose an available port; the selected port is shown in the startup URL.

## License

MIT
