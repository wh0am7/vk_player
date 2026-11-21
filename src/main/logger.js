const fs = require('fs');
const path = require('path');
const { app, shell } = require('electron');

class Logger {
  constructor() {
    // Save logs.txt in project root for easy user access, and fallback to userData
    this.rootLogPath = path.join(__dirname, '../../logs.txt');
    this.userDataLogPath = path.join(app.getPath('userData'), 'logs.txt');
    this.logFile = this.rootLogPath;

    this.init();
  }

  init() {
    try {
      const header = `\n=======================================================\n` +
                     `[${new Date().toISOString()}] Zalupify Starting\n` +
                     `App Version: 1.0.0\n` +
                     `Node: ${process.version}, Electron: ${process.versions.electron}, Chrome: ${process.versions.chrome}\n` +
                     `OS: ${process.platform} ${process.arch}\n` +
                     `Log file: ${this.logFile}\n` +
                     `=======================================================\n`;
      fs.appendFileSync(this.logFile, header, 'utf8');
    } catch (e) {
      // If root is not writable, switch to userData
      this.logFile = this.userDataLogPath;
      try {
        fs.appendFileSync(this.logFile, `[${new Date().toISOString()}] Fallback to userData log: ${this.logFile}\n`, 'utf8');
      } catch (err) {}
    }

    this.hookConsole();
  }

  write(level, message, ...args) {
    const timestamp = new Date().toISOString();
    let formattedArgs = '';
    if (args && args.length > 0) {
      formattedArgs = ' ' + args.map(a => (typeof a === 'object' ? JSON.stringify(a) : a)).join(' ');
    }
    const logLine = `[${timestamp}] [${level}] ${message}${formattedArgs}\n`;

    try {
      fs.appendFileSync(this.logFile, logLine, 'utf8');
    } catch (e) {}

    // Output to stdout as well
    if (level === 'ERROR') {
      process.stderr.write(logLine);
    } else {
      process.stdout.write(logLine);
    }
  }

  info(message, ...args) {
    this.write('INFO', message, ...args);
  }

  warn(message, ...args) {
    this.write('WARN', message, ...args);
  }

  error(message, ...args) {
    this.write('ERROR', message, ...args);
  }

  debug(message, ...args) {
    this.write('DEBUG', message, ...args);
  }

  hookConsole() {
    const origLog = console.log;
    const origWarn = console.warn;
    const origError = console.error;

    console.log = (...args) => {
      this.info(args.map(a => (typeof a === 'object' ? JSON.stringify(a) : a)).join(' '));
      origLog.apply(console, args);
    };

    console.warn = (...args) => {
      this.warn(args.map(a => (typeof a === 'object' ? JSON.stringify(a) : a)).join(' '));
      origWarn.apply(console, args);
    };

    console.error = (...args) => {
      this.error(args.map(a => (typeof a === 'object' ? JSON.stringify(a) : a)).join(' '));
      origError.apply(console, args);
    };

    process.on('uncaughtException', (err) => {
      this.error('Uncaught Exception:', err.stack || err.message || err);
    });

    process.on('unhandledRejection', (reason) => {
      this.error('Unhandled Promise Rejection:', reason && reason.stack ? reason.stack : reason);
    });
  }

  openLogs() {
    if (fs.existsSync(this.logFile)) {
      shell.openPath(this.logFile);
    } else if (fs.existsSync(this.userDataLogPath)) {
      shell.openPath(this.userDataLogPath);
    }
  }

  getLogPath() {
    return this.logFile;
  }
}

module.exports = new Logger();
