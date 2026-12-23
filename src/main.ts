const cmd = process.argv[2]
import(`./bin/${!cmd || cmd === "-h" || cmd === "--help" ? "help" : cmd}.js`)
