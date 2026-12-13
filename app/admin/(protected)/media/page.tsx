import { redirect } from 'next/navigation';

export default function MediaPage() {
  redirect('/admin/photos?tab=library');
}
