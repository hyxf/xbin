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
    distDir: './dist',
    port: 0,
    host: '127.0.0.1',
    openBrowser: false,
})
```

The directory must contain `index.html`. The server listens on `127.0.0.1:3000` by default. Set `port` to `0` to let the operating system choose an available port; the selected port is shown in the startup URL. `startServer()` returns the `http.Server`, so callers can read the bound address or stop the server with `server.close()`.

`startServer()` uses only the supplied configuration and does not read command-line arguments or register process signal handlers. `startServerFromCLI()` provides Commander argument parsing and graceful signal handling for CLI use.

To keep Commander argument parsing while choosing it explicitly, use the CLI adapter:

```typescript
import { startServerFromCLI } from '@hyxf/xbin/cli'

startServerFromCLI({
    name: 'My Site',
    description: 'Local static site server',
    distDir: './dist',
})
```

## License

MIT
