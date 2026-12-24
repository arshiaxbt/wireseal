// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import {
  buildModalityHubMetadata,
  ModalityHubPage,
  MULTIMODAL_HUB_CONFIGS,
} from '../free/modality-hub';

const CONFIG = MULTIMODAL_HUB_CONFIGS['free-embeddings-rerank-api'];

export const metadata: Metadata = buildModalityHubMetadata(CONFIG);

export default function FreeEmbeddingsRerankApiPage() {
  return <ModalityHubPage config={CONFIG} />;
}
