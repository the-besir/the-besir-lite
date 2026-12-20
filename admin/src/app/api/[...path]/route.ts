import { createProxy } from '@/lib/bff';

const handle = createProxy('lite_admin');
export { handle as GET, handle as POST, handle as PATCH, handle as PUT, handle as DELETE };
