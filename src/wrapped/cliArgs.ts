/**
 * The arguments of a script as the person typed them.
 *
 * `pnpm run <script> -- <args>` hands the script the `--` too. To `parseArgs` a `--` ends the
 * options, so every flag after it became a positional: `-- <folder> --dry-run` was two
 * positionals and no dry run. Only a leading `--` is pnpm's; a later one is the caller's own.
 */
export const scriptArgs = (argv: readonly string[]): string[] => (argv[0] === '--' ? argv.slice(1) : [...argv])
