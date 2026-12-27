// SPDX-License-Identifier: AGPL-3.0-only
import { permanentRedirect } from 'next/navigation';

export default function PlaygroundRedirectPage() {
  permanentRedirect('/chat');
}
