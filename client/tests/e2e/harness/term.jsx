import { createRoot } from 'react-dom/client';
import '../../../src/index.css';
import { DialogProvider } from '../../../src/components/DialogProvider';
import TerminalPanel from '../../../src/components/terminal/TerminalPanel';
import * as bus from '../../../src/lib/terminal/bus';
import { openBlockInTerminal } from '../../../src/lib/terminal/openBlock';

const blocks = [
  { id: 'c1', type: 'code', language: 'python', content: { title: 'squares', text: 'for i in range(1, 4):\n    print(i, i * i)\n' } },
  { id: 'c2', type: 'code', language: 'cpp', content: { title: 'hello cpp', text: '#include <iostream>\nint main(){ int n; std::cin >> n; std::cout << "twice " << 2*n << std::endl; }\n', stdin: '21' } },
  { id: 'd1', type: 'docker', content: { title: 'web', dockerfile: 'FROM alpine:3.20\nCMD ["echo", "from the docker block"]\n' } },
];
window.__updates = [];
bus.registerNote({ noteId: 'n1', title: () => 'My Note', blocks: () => blocks, updateBlock: (id, patch) => { window.__updates.push({ id, patch }); const b = blocks.find((x) => x.id === id); if (b) Object.assign(b, patch); } });
bus.setTerminal({ open: true, height: 520 });
window.__bus = bus;
window.__open = (i) => openBlockInTerminal(blocks[i]);
window.__blocks = blocks;
createRoot(document.getElementById('root')).render(
  <DialogProvider>
    <div style={{ flex: 1 }} />
    <TerminalPanel />
  </DialogProvider>
);
