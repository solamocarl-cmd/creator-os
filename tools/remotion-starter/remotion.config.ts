import {Config} from '@remotion/cli/config';

// Use the browser that is already installed here instead of downloading one.
const shell = '/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
import {existsSync} from 'node:fs';
if (existsSync(shell)) Config.setBrowserExecutable(shell);
Config.setVideoImageFormat('jpeg');
Config.setConcurrency('50%');
