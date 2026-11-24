import { redirect } from 'next/navigation.js';

export default function WorkspaceIndexPage({ params }: { params: { workspaceSlug: string } }) {
  redirect(`/w/${encodeURIComponent(params.workspaceSlug)}/work-items`);
}
