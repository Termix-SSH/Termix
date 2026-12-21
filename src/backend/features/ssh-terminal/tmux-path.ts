/**
 * The first line of an `sh -s` script that runs tmux. A command run over SSH
 * gets the host's bare PATH, which on macOS is /usr/bin:/bin:/usr/sbin:/sbin,
 * so a tmux installed with Homebrew isn't found there. This puts the folders
 * Tmux Monitor uses in front, in the same order, so these commands find the
 * same tmux it does.
 */
export const TMUX_PATH_LINE =
  'PATH="/opt/homebrew/bin:/usr/local/bin:/opt/bin:/usr/pkg/bin${PATH:+:$PATH}"; export PATH';
