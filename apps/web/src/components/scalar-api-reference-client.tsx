'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import {
  ApiReferenceReact,
  type AnyApiReferenceConfiguration,
} from '@scalar/api-reference-react';
import '@scalar/api-reference-react/style.css';

export interface ScalarApiReferenceClientProps {
  readonly configuration: AnyApiReferenceConfiguration;
}

export default function ScalarApiReferenceClient({
  configuration,
}: ScalarApiReferenceClientProps) {
  return <ApiReferenceReact configuration={configuration} />;
}
