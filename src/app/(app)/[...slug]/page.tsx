import { notFound, redirect } from 'next/navigation';
import { RoutePlaceholder } from '@/components/shell/route_placeholder';
import { activeSidebarNav, isKnownAppPath, normalizeAppPath, routeTitle } from '@/lib/ui/routes';

interface CatchAllPageProps {
  params: Promise<{ slug?: string[] }>;
}

/** Route map fallback for protected pages; static page tasks replace each route incrementally. */
export default async function AppCatchAllPage({ params }: CatchAllPageProps) {
  const { slug } = await params;
  const rawPath = slug && slug.length > 0 ? `/${slug.join('/')}` : '/';
  const canonicalPath = normalizeAppPath(rawPath);
  if (canonicalPath !== rawPath) {
    redirect(canonicalPath);
  }
  if (!isKnownAppPath(canonicalPath)) {
    notFound();
  }

  const title = routeTitle(canonicalPath);
  const isChatSurface =
    canonicalPath === '/' || canonicalPath === '/chat' || canonicalPath.startsWith('/chat/');
  const nav = activeSidebarNav(canonicalPath);
  const description = nav
    ? `当前正在访问「${title}」。页面交互与数据接入将在对应页面任务中完成。`
    : `当前正在访问「${title}」。页面交互与数据接入将在对应页面任务中完成。`;

  return <RoutePlaceholder title={title} description={description} chatSurface={isChatSurface} />;
}
