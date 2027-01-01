import {canOperate, type SessionUser} from '#lib/auth.js';
import {localeMessages} from '#lib/locale-messages.js';
import type {DisplayLanguage} from '#lib/localization.js';
import {breadcrumbsForPath, sidebarGroups} from './sidebarNavigation';

export type Destination = {
	id: string;
	href: string;
	command?: App.PageState['command'];
	label: string;
	context: string;
	keywords: string;
};

const aliases: Record<string, string> = {
	employees: '社員 名簿 従業員一覧 staff directory employee list',
	employeeAnalytics: '社員分析 employee statistics',
	addEmployee: '社員登録 従業員登録 新規従業員 register employee create employee',
	workflows: '申請一覧 requests applications',
	request: '申請する 申請作成 apply create request',
	pending: '申請 承認待ち pending approvals requests',
	appearance: 'テーマ 配色 行の高さ 表示密度 theme color density',
	itAssets: 'IT資産 devices equipment',
	softwareLicenses: 'ソフトウェア software',
	myPage: 'ホーム home'
};

export const normalize = (value: string) => value.normalize('NFKC').toLowerCase().trim();

export function destinations(user: SessionUser, language: DisplayLanguage): Destination[] {
	const nav = localeMessages[language].navigation;
	const other = localeMessages[language === 'ja' ? 'en' : 'ja'].navigation;
	const pages: Destination[] = [];
	function add(id: string, href: string, label: string, alt: string, context = '', command?: Destination['command']) {
		pages.push({id, href, label, context, command, keywords: normalize([label, alt, context, aliases[id]].join(' '))});
	}
	add('myPage', '/my-page', nav.items.myPage, other.items.myPage);
	for (const group of sidebarGroups(language, user)) {
		if (group.systemAdministratorOnly && !user.capabilities.canManageSystemSettings) continue;
		for (const {id, href, text} of group.items) {
			if (!href) continue;
			if (['employees','employeeAnalytics'].includes(id) && !canOperate(user,'employees.read')) continue;
			if (id === 'books' && !canOperate(user,'books.read')) continue;
			if (id === 'itAssets' && !user.capabilities.canReadAssets) continue;
			const trail = breadcrumbsForPath(href, text, language === 'ja' ? 'en' : 'ja');
			add(id, href, text, trail.slice(1).map(part => part.label).join(' '), group.label);
			if (id === 'employees' && user.capabilities.canManageEmployees && canOperate(user,'employees.create')) {
				add('addEmployee', href, nav.palette.addEmployee, other.palette.addEmployee, text, 'addEmployee');
			}
			if (id === 'workflows') {
				if (canOperate(user,'workflows.create')) add('request', href, nav.palette.request, other.palette.request, text, 'request');
				if (canOperate(user,'workflows.approve')) add('pending', href, nav.palette.pending, other.palette.pending, text, 'pending');
			}
		}
	}
	add('settings', '/personal-settings', nav.settings, other.settings);
	add('appearance', '/personal-settings', nav.palette.appearance, other.palette.appearance, nav.settings, 'appearance');
	return pages;
}

export function matches(pages: Destination[], query: string) {
	const key = normalize(query);
	if (!key) return pages;
	const terms = key.split(/\s+/);
	const rank = (entry: Destination) => normalize(entry.label) === key ? -1 : normalize(entry.label).startsWith(key) ? 0 : entry.keywords.includes(key) ? 1 : 2;
	return pages.filter(entry => terms.every(term => entry.keywords.includes(term))).sort((a,b) => rank(a)-rank(b));
}
