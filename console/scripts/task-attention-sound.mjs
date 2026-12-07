import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const sound = fileURLToPath(new URL('./assets/task-attention.wav', import.meta.url));
const players = {
  darwin: [['/usr/bin/afplay', [sound]]],
  win32: [['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '([System.Media.SoundPlayer]::new($env:MXSTUDIO_ATTENTION_WAV)).PlaySync()']]],
  linux: [
    ['paplay', [sound]],
    ['aplay', ['-q', sound]],
    ['ffplay', ['-loglevel', 'error', '-nodisp', '-autoexit', sound]],
  ],
};

export async function playTaskAttention() {
  for (const [command, args] of players[process.platform] || []) {
    const played = await new Promise(resolve => {
      execFile(command, args, {
        windowsHide:true,
        timeout:5000,
        env:{...process.env, MXSTUDIO_ATTENTION_WAV:sound},
      }, error => resolve(!error));
    });
    if (played) return true;
  }
  return false;
}
