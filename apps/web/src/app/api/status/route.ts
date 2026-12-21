import { NextResponse } from 'next/server';
import { getWiresealDirectoryData } from '@/lib/wireseal-data';

export async function GET() {
  const data = await getWiresealDirectoryData();

  let liveModels = 0;
  let offlineModels = 0;
  let challengeVerifiedModels = 0;
  let trafficObservedModels = 0;
  let totalObservedCalls24h = 0;

  for (const entry of data.models) {
    if (entry.liveAvailable) liveModels++;
    else offlineModels++;
    if (entry.verificationState === 'challenge-verified') challengeVerifiedModels++;
    if (entry.verificationState === 'traffic-observed') trafficObservedModels++;
    totalObservedCalls24h += entry.passive.observedCalls24h;
  }

  return NextResponse.json(
    {
      generatedAt: data.generatedAt,
      source: data.source,
      summary: {
        totalModels: data.models.length,
        liveModels,
        offlineModels,
        challengeVerifiedModels,
        trafficObservedModels,
        totalObservedCalls24h,
        totalProviders: data.providers.length,
        incidentsCount: data.incidents.length,
      },
      checkpoint: data.checkpoint,
      providers: data.providers,
      models: data.models,
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=60',
      },
    },
  );
}
