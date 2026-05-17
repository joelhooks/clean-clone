import { redirect } from '@sveltejs/kit';

export function GET({ cookies }) {
	cookies.delete('better-auth.session_token', { path: '/' });
	cookies.delete('better-auth.session_data', { path: '/' });
	cookies.delete('__Secure-better-auth.session_token', { path: '/' });
	cookies.delete('__Secure-better-auth.session_data', { path: '/' });
	redirect(302, '/');
}
