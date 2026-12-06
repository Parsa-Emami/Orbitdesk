import { redirect } from 'next/navigation.js';

export default async function WorkspaceIndexPage({
  params,
}: {
  params: Promise<{ workspaceSlug: string }>;
}) {
  const { workspaceSlug } = await params;
  redirect(`/w/${encodeURIComponent(workspaceSlug)}/work-items`);
}
