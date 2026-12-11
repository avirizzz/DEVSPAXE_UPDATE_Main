import { createEmbedExtension } from '../../../src/components/editor/createEmbedExtension';
import DatasetBlock from '../../../src/components/DatasetBlock';
import PipelineBlock from '../../../src/components/PipelineBlock';
import DockerBlock from '../../../src/components/DockerBlock';
import KubeBlock from '../../../src/components/KubeBlock';
import { DOCKER_TEMPLATES } from '../../../src/lib/dockerfile';
import { KUBE_TEMPLATES } from '../../../src/lib/kube';
import { PIPELINE_TEMPLATES } from '../../../src/lib/pipelineRun';
import { MathInline, MathBlock } from '../../../src/components/editor/MathNodes';
export const extensions = [
  createEmbedExtension({ name: 'datasetEmbed', Component: DatasetBlock, label: 'dataset', resizable: 'width' }),
  createEmbedExtension({ name: 'pipelineEmbed', Component: PipelineBlock, label: 'pipeline', needsAllBlocks: true }),
  createEmbedExtension({ name: 'dockerEmbed', Component: DockerBlock, label: 'Dockerfile' }),
  createEmbedExtension({ name: 'kubeEmbed', Component: KubeBlock, label: 'Kubernetes block' }),
];
export const seed = (store) => {
  store.set({ id: 'dk1', type: 'docker', content: { dockerfile: DOCKER_TEMPLATES.find((t) => t.id === 'node-good').dockerfile, dockerignore: DOCKER_TEMPLATES.find((t) => t.id === 'node-good').dockerignore } });
  store.set({ id: 'k1', type: 'kubernetes', content: { yaml: KUBE_TEMPLATES.find((t) => t.id === 'crash').yaml } });
  store.set({ id: 'pl1', type: 'pipeline', content: { yaml: PIPELINE_TEMPLATES.find((t) => t.id === 'node').yaml } });
  store.set({ id: 'ds1', type: 'dataset', content: { name: '', csv: '' } });
  store.set({ id: 'py3', type: 'code', language: 'python', content: { text: 'import pandas as pd\ndf = pd.read_csv("study_habits.csv")\nprint(df["sleep_hours"].isna().sum(), "missing")\ndf.groupby("subject")["exam_score"].mean().round(1)\n', title: 'read' } });
};
export const docBefore = [{ type: 'dockerEmbed', attrs: { blockId: 'dk1' } }, { type: 'kubeEmbed', attrs: { blockId: 'k1' } }, { type: 'pipelineEmbed', attrs: { blockId: 'pl1' } }, { type: 'datasetEmbed', attrs: { blockId: 'ds1' } }, { type: 'codeEmbed', attrs: { blockId: 'py3' } }];
export const nodeExtensions = [MathInline, MathBlock];
