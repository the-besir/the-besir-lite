import { createProxy } from '@/lib/bff';

const handle = createProxy('lite_token');
export { handle as GET, handle as POST, handle as PATCH, handle as PUT, handle as DELETE };
