// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { api } from './api';
import { UI_THEME_STORAGE_KEY } from './appearance';
import { LoginPage } from './App';
import { TagField } from './components';
import { ReportPage } from './pages/ReportPage';
import { SearchPage } from './pages/SearchPage';
import { SettingsPage } from './pages/SettingsPage';

vi.mock('./api', () => ({
  api: vi.fn()
}));

const mockedApi = vi.mocked(api);

function queryWrapper(client: QueryClient, children: ReactNode) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function renderSearchPage(
  tags: Array<{ id: string; name: string; color: string }>,
  items: Array<Record<string, unknown>> = []
) {
  mockedApi.mockImplementation((path: string) => {
    if (path === '/api/projects') return Promise.resolve({ projects: [] }) as never;
    if (path === '/api/tags') return Promise.resolve({ tags }) as never;
    if (path.startsWith('/api/search?')) {
      return Promise.resolve({ items, page: 1, hasMore: false }) as never;
    }
    throw new Error(`Unexpected API path: ${path}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    queryWrapper(
      client,
      <MemoryRouter>
        <SearchPage />
      </MemoryRouter>
    )
  );
}

const categoryPickerUser = {
  id: 'user-1',
  displayName: '测试用户',
  email: null,
  avatarUrl: null,
  timezone: 'Asia/Shanghai'
};

function renderCategoryPickerReport(
  categories: Array<{ id: string; name: string; position: number; archivedAt: string | null }>,
  mutate: (path: string, init?: RequestInit) => Promise<unknown>,
  weeksUnavailable = false
) {
  const report = {
    id: 'report-34',
    weekYear: 2026,
    weekNumber: 34,
    weekStart: '2026-08-17',
    weekEnd: '2026-08-23',
    version: 1,
    author: { id: 'user-1', displayName: '测试用户' },
    items: [
      {
        id: 'item-1',
        reportId: 'report-34',
        importedFromItemId: null,
        projectId: 'project-1',
        categoryId: 'category-devops',
        type: 'completed' as const,
        contentMd: '已有任务',
        occurredOn: null,
        progress: 'completed' as const,
        note: '',
        position: 0,
        version: 1,
        tags: []
      }
    ],
    calendarDays: [],
    holidayDataAvailable: true
  };
  mockedApi.mockImplementation((path: string, init?: RequestInit) => {
    if (path === '/api/reports/2026/34') return Promise.resolve(report) as never;
    if (path === '/api/report-weeks/2026')
      if (weeksUnavailable) return Promise.reject(new Error('week summary failed'));
      else return Promise.resolve({ year: 2026, weeks: [{ weekNumber: 34, itemCount: 1 }] }) as never;
    if (path === '/api/projects')
      return Promise.resolve({
        projects: [{ id: 'project-1', name: '客户端', color: '#CF4F1C', position: 0, archivedAt: null }]
      }) as never;
    if (path === '/api/categories') return Promise.resolve({ categories }) as never;
    return mutate(path, init) as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    queryWrapper(
      client,
      <MemoryRouter initialEntries={['/week/2026/34']}>
        <Routes>
          <Route path="/week/:year/:week" element={<ReportPage user={categoryPickerUser} />} />
        </Routes>
      </MemoryRouter>
    )
  );
}

afterEach(() => {
  cleanup();
  mockedApi.mockReset();
  vi.unstubAllGlobals();
  localStorage.removeItem(UI_THEME_STORAGE_KEY);
  document.documentElement.dataset.theme = 'ios-glass';
});

describe('interactive limits and login availability', () => {
  it.each(['/api/settings', '/api/auth/accounts', '/api/auth/providers'])(
    'keeps local appearance and unrelated settings usable when %s fails',
    async (failedPath) => {
      mockedApi.mockImplementation((path: string) => {
        if (path === failedPath) return Promise.reject(new Error('本区域暂不可用'));
        if (path === '/api/settings')
          return Promise.resolve({
            profile: { displayName: '独立资料', timezone: 'Asia/Shanghai', avatarUrl: null, email: null },
            workspace: { id: 'independent', name: '独立空间', type: 'personal' },
            workspaces: [],
            members: [],
            invitations: [],
            role: 'owner'
          }) as never;
        return Promise.resolve({
          reports: [],
          hasMore: false,
          accounts: [],
          providers: [],
          tags: [],
          categories: [],
          projects: []
        }) as never;
      });
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        queryWrapper(
          client,
          <MemoryRouter>
            <SettingsPage />
          </MemoryRouter>
        )
      );
      expect(await screen.findByText('本区域暂不可用')).toBeTruthy();
      for (const path of ['/api/projects', '/api/categories', '/api/tags']) {
        expect(mockedApi.mock.calls.some(([requested]) => requested === path)).toBe(false);
      }
      for (const name of ['项目管理', '条目分类', '标签管理']) {
        expect(screen.queryByRole('heading', { name })).toBeNull();
      }
      await userEvent.click(screen.getByRole('radio', { name: /夜间玻璃/ }));
      expect(document.documentElement.dataset.theme).toBe('night');
      if (failedPath !== '/api/settings') {
        expect(screen.getByDisplayValue('独立资料')).toBeTruthy();
        expect(screen.getAllByRole('button', { name: '上传头像' })).toHaveLength(1);
        expect(screen.queryByRole('button', { name: '上传自定义头像' })).toBeNull();
        expect(document.querySelector<HTMLInputElement>('input[type=file]')?.hidden).toBe(true);
      }
      const count = mockedApi.mock.calls.filter(([path]) => path === failedPath).length;
      await userEvent.click(screen.getByRole('button', { name: /重新加载/ }));
      await waitFor(() =>
        expect(mockedApi.mock.calls.filter(([path]) => path === failedPath).length).toBe(count + 1)
      );
    }
  );
  it.each([
    '/week/2025/53',
    '/week/2026/0',
    '/week/2026/-1',
    '/week/2026/1.5',
    '/week/NaN/1',
    '/week/2201/1'
  ])('redirects invalid ISO week route %s without fetching it', async (path) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      queryWrapper(
        client,
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/week/:year/:week" element={<ReportPage user={categoryPickerUser} />} />
            <Route path="/" element={<div>返回本周</div>} />
          </Routes>
        </MemoryRouter>
      )
    );
    expect(await screen.findByText('返回本周')).toBeTruthy();
    expect(mockedApi).not.toHaveBeenCalled();
  });
  it('keeps reports available when week summary fails and retries independently', async () => {
    renderCategoryPickerReport([], async () => ({}), true);
    expect(await screen.findByText('已有任务')).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /选择周次/ }));
    expect(await screen.findByText('周次内容状态暂不可用，仍可选择周次。')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /内容状态未知/ })).toHaveLength(53);
    const before = mockedApi.mock.calls.filter(([path]) => path === '/api/report-weeks/2026').length;
    await user.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() =>
      expect(mockedApi.mock.calls.filter(([path]) => path === '/api/report-weeks/2026').length).toBe(
        before + 1
      )
    );
  });
  it('switches visual themes from the settings page and removes retired appearance controls', async () => {
    mockedApi.mockImplementation((path: string) => {
      if (path === '/api/settings')
        return Promise.resolve({
          profile: {
            displayName: '测试用户',
            email: 'user@example.com',
            timezone: 'Asia/Shanghai',
            avatarUrl: null
          },
          workspace: { id: 'workspace-1', name: '个人空间', type: 'personal' },
          workspaces: [{ id: 'workspace-1', name: '个人空间', type: 'personal', role: 'owner' }],
          members: [],
          invitations: [],
          role: 'owner'
        }) as never;
      if (path.startsWith('/api/settings/departed-reports'))
        return Promise.resolve({ reports: [], hasMore: false }) as never;
      if (path === '/api/auth/accounts') return Promise.resolve({ accounts: [] }) as never;
      if (path === '/api/auth/providers')
        return Promise.resolve({ devAuthEnabled: true, providers: [] }) as never;
      if (path === '/api/tags') return Promise.resolve({ tags: [] }) as never;
      if (path === '/api/categories') return Promise.resolve({ categories: [] }) as never;
      if (path === '/api/projects') return Promise.resolve({ projects: [] }) as never;
      throw new Error(`Unexpected API path: ${path}`);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      queryWrapper(
        client,
        <MemoryRouter>
          <SettingsPage />
        </MemoryRouter>
      )
    );

    const glass = await screen.findByRole('radio', { name: /iOS 液态玻璃/ });
    const night = screen.getByRole('radio', { name: /夜间玻璃/ });
    expect((glass as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole('radio', { name: /Paperline/ })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: '启用紧凑模式' })).toBeNull();
    night.focus();
    await userEvent.keyboard(' ');
    expect((night as HTMLInputElement).checked).toBe(true);
    expect(document.documentElement.dataset.theme).toBe('night');
    expect(localStorage.getItem(UI_THEME_STORAGE_KEY)).toBe('night');
    await userEvent.click(screen.getByRole('radio', { name: /随时间自动/ }));
    expect(localStorage.getItem(UI_THEME_STORAGE_KEY)).toBe('auto');
  });

  it('offers import from an empty section and copies grouped text from the whole report', async () => {
    const report = {
      id: 'report-34',
      weekYear: 2026,
      weekNumber: 34,
      weekStart: '2026-08-17',
      weekEnd: '2026-08-23',
      version: 1,
      author: { id: 'user-1', displayName: '测试用户' },
      items: [
        {
          id: 'item-1',
          reportId: 'report-34',
          importedFromItemId: null,
          projectId: 'project-1',
          categoryId: 'category-1',
          type: 'next_plan',
          contentMd: '验证客户端',
          occurredOn: null,
          progress: 'incomplete',
          note: '',
          position: 0,
          version: 1,
          tags: []
        }
      ],
      calendarDays: [],
      holidayDataAvailable: true
    };
    mockedApi.mockImplementation((path: string) => {
      if (path === '/api/reports/2026/34') return Promise.resolve(report) as never;
      if (path === '/api/reports/2026/33')
        return Promise.resolve({
          ...report,
          id: 'report-33',
          weekNumber: 33,
          weekStart: '2026-08-10',
          weekEnd: '2026-08-16'
        }) as never;
      if (path === '/api/report-weeks/2026') return Promise.resolve({ year: 2026, weeks: [] }) as never;
      if (path === '/api/projects')
        return Promise.resolve({
          projects: [{ id: 'project-1', name: '中原证券', color: '#CF4F1C', position: 0, archivedAt: null }]
        }) as never;
      if (path === '/api/categories')
        return Promise.resolve({
          categories: [{ id: 'category-1', name: '鸿蒙PC', position: 0, archivedAt: null }]
        }) as never;
      throw new Error(`Unexpected API path: ${path}`);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      queryWrapper(
        client,
        <MemoryRouter initialEntries={['/week/2026/34?item=missing-item']}>
          <Routes>
            <Route
              path="/week/:year/:week"
              element={
                <ReportPage
                  user={{
                    id: 'user-1',
                    displayName: '测试用户',
                    email: null,
                    avatarUrl: null,
                    timezone: 'Asia/Shanghai'
                  }}
                />
              }
            />
          </Routes>
        </MemoryRouter>
      )
    );

    const openImport = await screen.findByRole('button', { name: '引入上周任务' });
    expect(openImport.textContent).toBe('');
    expect(openImport.getAttribute('title')).toBe('引入上周任务');
    expect(screen.getByText('8月17日—8月23日')).toBeTruthy();
    expect(screen.getAllByText('第34周')).toHaveLength(1);
    expect(screen.queryByText(/WEEK 34/)).toBeNull();
    expect(screen.getByText('未找到要打开的周报条目，可能已被删除或不属于当前周。')).toBeTruthy();
    expect(screen.getByRole('button', { name: '添加一条本周完成' })).toBeTruthy();
    const copyReport = screen.getByRole('button', { name: '复制汇报' });
    expect(copyReport.textContent).toBe('');
    expect(copyReport.getAttribute('title')).toBe('复制汇报');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }
    });
    await userEvent.click(copyReport);
    expect(await screen.findByText('复制汇报失败，请检查浏览器剪贴板权限后重试。')).toBeTruthy();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    });
    await userEvent.click(copyReport);
    const copiedReport = await screen.findByRole('button', { name: '已复制' });
    expect(copiedReport.textContent).toBe('');
    expect(copiedReport.getAttribute('title')).toBe('已复制');
    expect(writeText).toHaveBeenCalledWith(
      [
        '第 34 周工作汇报（2026-08-17 至 2026-08-23）',
        '汇报人：测试用户',
        '',
        '【本周完成】',
        '无',
        '',
        '【其他记录】',
        '无',
        '',
        '【下周计划】',
        '中原证券',
        '[鸿蒙PC]',
        '1. 验证客户端（推进中）'
      ].join('\n')
    );
    await userEvent.click(openImport);
    expect(await screen.findByRole('dialog', { name: '引入上周任务' })).toBeTruthy();
  });

  it('shows the desktop week context only after the full overview scrolls above the viewport', async () => {
    let intersectionCallback: IntersectionObserverCallback | null = null;
    class MockIntersectionObserver implements IntersectionObserver {
      readonly root = null;
      readonly rootMargin = '0px';
      readonly thresholds = [0];
      constructor(callback: IntersectionObserverCallback) {
        intersectionCallback = callback;
      }
      disconnect = vi.fn();
      observe = vi.fn();
      takeRecords = () => [];
      unobserve = vi.fn();
    }
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const report = {
      id: 'report-34',
      weekYear: 2026,
      weekNumber: 34,
      weekStart: '2026-08-17',
      weekEnd: '2026-08-23',
      version: 1,
      author: { id: 'user-1', displayName: '测试用户' },
      items: [],
      calendarDays: [],
      holidayDataAvailable: true
    };
    mockedApi.mockImplementation((path: string) => {
      if (path === '/api/reports/2026/34') return Promise.resolve(report) as never;
      if (path === '/api/report-weeks/2026') return Promise.resolve({ year: 2026, weeks: [] }) as never;
      if (path === '/api/projects') return Promise.resolve({ projects: [] }) as never;
      if (path === '/api/categories') return Promise.resolve({ categories: [] }) as never;
      throw new Error(`Unexpected API path: ${path}`);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      queryWrapper(
        client,
        <MemoryRouter initialEntries={['/week/2026/34']}>
          <Routes>
            <Route
              path="/week/:year/:week"
              element={
                <ReportPage
                  user={{
                    id: 'user-1',
                    displayName: '测试用户',
                    email: null,
                    avatarUrl: null,
                    timezone: 'Asia/Shanghai'
                  }}
                />
              }
            />
          </Routes>
        </MemoryRouter>
      )
    );

    await screen.findByRole('button', { name: '引入上周任务' });
    expect(document.querySelector('.week-scroll-summary')).toBeNull();
    expect(intersectionCallback).not.toBeNull();
    act(() => {
      intersectionCallback!(
        [
          {
            isIntersecting: false,
            boundingClientRect: { bottom: 120 }
          } as IntersectionObserverEntry
        ],
        {} as IntersectionObserver
      );
    });
    expect(document.querySelector('.week-scroll-summary')).toBeNull();
    act(() => {
      intersectionCallback!(
        [
          {
            isIntersecting: false,
            boundingClientRect: { bottom: -1 }
          } as IntersectionObserverEntry
        ],
        {} as IntersectionObserver
      );
    });
    const summary = document.querySelector('.week-scroll-summary');
    expect(summary?.textContent).toContain('第34周');
    expect(summary?.textContent).toContain('8月17日—8月23日');
    expect(summary?.textContent).toContain('汇报人：测试用户');
    expect(summary?.getAttribute('aria-hidden')).toBe('true');
    act(() => {
      intersectionCallback!(
        [
          {
            isIntersecting: true,
            boundingClientRect: { bottom: 46 }
          } as IntersectionObserverEntry
        ],
        {} as IntersectionObserver
      );
    });
    expect(document.querySelector('.week-scroll-summary')).toBeNull();
  });

  it('opens details with one click and exposes explicit and keyboard editing', async () => {
    const report = {
      id: 'report-34',
      weekYear: 2026,
      weekNumber: 34,
      weekStart: '2026-08-17',
      weekEnd: '2026-08-23',
      version: 1,
      author: { id: 'user-1', displayName: '测试用户' },
      items: [
        {
          id: 'item-1',
          reportId: 'report-34',
          importedFromItemId: null,
          projectId: 'project-1',
          categoryId: 'category-1',
          type: 'completed' as const,
          contentMd: '完成接口改造',
          occurredOn: '2026-08-18',
          progress: 'completed' as const,
          note: '等待发布窗口',
          position: 0,
          version: 1,
          tags: [{ id: 'tag-1', name: '重点', color: '#CF4F1C' }]
        }
      ],
      calendarDays: [],
      holidayDataAvailable: true
    };
    mockedApi.mockImplementation((path: string) => {
      if (path === '/api/reports/2026/34') return Promise.resolve(report) as never;
      if (path === '/api/report-weeks/2026') return Promise.resolve({ year: 2026, weeks: [] }) as never;
      if (path === '/api/projects')
        return Promise.resolve({
          projects: [{ id: 'project-1', name: '客户端', color: '#CF4F1C', position: 0, archivedAt: null }]
        }) as never;
      if (path === '/api/categories')
        return Promise.resolve({
          categories: [{ id: 'category-1', name: '开发', position: 0, archivedAt: null }]
        }) as never;
      if (path === '/api/tags')
        return Promise.resolve({ tags: [{ id: 'tag-1', name: '重点', color: '#CF4F1C' }] }) as never;
      if (path === '/api/report-items/item-1/attachments')
        return Promise.resolve({ attachments: [] }) as never;
      throw new Error(`Unexpected API path: ${path}`);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      queryWrapper(
        client,
        <MemoryRouter initialEntries={['/week/2026/34?item=item-1']}>
          <Routes>
            <Route
              path="/week/:year/:week"
              element={
                <ReportPage
                  user={{
                    id: 'user-1',
                    displayName: '测试用户',
                    email: null,
                    avatarUrl: null,
                    timezone: 'Asia/Shanghai'
                  }}
                />
              }
            />
          </Routes>
        </MemoryRouter>
      )
    );

    expect(await screen.findByRole('dialog', { name: '周报详情 · 第 1 条' })).toBeTruthy();
    expect(await screen.findByRole('textbox', { name: '正文内容' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Markdown 源码' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '编辑 Markdown' })).toBeNull();
    expect(screen.queryByRole('button', { name: '完成编辑' })).toBeNull();
    expect(screen.queryByText('发生日期')).toBeNull();
    expect(screen.queryByText('栏目')).toBeNull();
    // 元信息只保留「备注」，其余字段整体挪到整个详情页的最底部。
    const metaRow = document.querySelector('.detail-meta-row');
    expect(metaRow).toBeTruthy();
    expect(metaRow?.children.length).toBe(1);
    expect(metaRow?.textContent).toContain('备注');
    expect(metaRow?.textContent).not.toContain('所属项目');
    expect(screen.getByRole('textbox', { name: '备注' })).toBeTruthy();
    const detailRoot = document.querySelector('.report-detail-editor');
    const blocks = detailRoot ? Array.from(detailRoot.children).map((child) => child.className) : [];
    expect(blocks[blocks.length - 1]).toContain('detail-meta-footer');
    const footer = document.querySelector('.detail-meta-footer');
    expect(footer?.textContent).toContain('所属项目');
    expect(footer?.textContent).toContain('条目分类');
    expect(footer?.textContent).toContain('标签');
    expect(footer?.textContent).toContain('进度');
    const projectField = screen.getByRole('combobox', { name: '所属项目' }) as HTMLSelectElement;
    expect(projectField.selectedOptions[0]?.textContent).toContain('客户端');
    const categoryField = screen.getByRole('combobox', { name: '条目分类' }) as HTMLSelectElement;
    expect(categoryField.selectedOptions[0]?.textContent).toContain('开发');
    expect(await screen.findByText('重点')).toBeTruthy();
    expect((screen.getByRole('textbox', { name: '备注' }) as HTMLInputElement).value).toBe('等待发布窗口');
    await userEvent.click(screen.getByRole('button', { name: '关闭' }));
    await userEvent.click(screen.getByRole('button', { name: '完成接口改造' }));
    expect(screen.getByRole('dialog', { name: '周报详情 · 第 1 条' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '关闭' }));
    const editContent = screen.getByRole('button', { name: '编辑第 1 条内容' });
    expect(editContent.closest('.row-content-cell')).toBeTruthy();
    expect(editContent.closest('.row-actions')).toBeNull();
    await userEvent.click(editContent);
    expect(screen.getByRole('textbox', { name: '本周完成第 1 条内容' })).toBeTruthy();
    await userEvent.keyboard('{Escape}');

    const projectName = screen.getByRole('button', { name: '客户端' });
    projectName.focus();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('textbox', { name: '编辑项目名称' })).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    const categoryName = screen.getByRole('button', { name: '编辑分类 开发' });
    categoryName.focus();
    await userEvent.keyboard('{F2}');
    expect(screen.getByRole('textbox', { name: '编辑分类 开发' })).toBeTruthy();
  });

  it('adds a blank item with an existing active category from the unified picker', async () => {
    const requests: Array<{ path: string; body: Record<string, unknown> }> = [];
    renderCategoryPickerReport(
      [
        { id: 'category-devops', name: 'DevOps', position: 0, archivedAt: null },
        { id: 'category-operations', name: '运维', position: 1, archivedAt: null },
        { id: 'category-archived', name: '历史分类', position: 2, archivedAt: '2026-08-01T00:00:00Z' }
      ],
      (path, init) => {
        if (path === '/api/reports/report-34/items') {
          requests.push({ path, body: JSON.parse(String(init?.body)) });
          return Promise.resolve({ id: 'item-new' });
        }
        throw new Error(`Unexpected API path: ${path}`);
      }
    );

    await userEvent.click(await screen.findByRole('button', { name: '添加分类' }));
    let dialog = screen.getByRole('dialog', { name: '添加分类 · 客户端' });
    expect(dialog.textContent).toContain('选择分类后将在当前栏目添加一条空白任务。');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: '添加分类 · 客户端' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '添加分类' }));
    dialog = screen.getByRole('dialog', { name: '添加分类 · 客户端' });
    expect(dialog).toBeTruthy();
    expect(screen.queryByRole('option', { name: '历史分类' })).toBeNull();
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: '选择已有分类' }),
      'category-operations'
    );
    await userEvent.click(screen.getByRole('button', { name: '使用分类' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '添加分类 · 客户端' })).toBeNull());
    expect(requests).toEqual([
      {
        path: '/api/reports/report-34/items',
        body: {
          type: 'completed',
          projectId: 'project-1',
          categoryId: 'category-operations',
          contentMd: ''
        }
      }
    ]);
  });

  it('reuses a normalized active name and blocks an archived category name', async () => {
    const mutationPaths: string[] = [];
    renderCategoryPickerReport(
      [
        { id: 'category-devops', name: 'DevOps', position: 0, archivedAt: null },
        { id: 'category-archived', name: '历史分类', position: 1, archivedAt: '2026-08-01T00:00:00Z' }
      ],
      (path) => {
        mutationPaths.push(path);
        if (path === '/api/reports/report-34/items') return Promise.resolve({ id: 'item-new' });
        throw new Error(`Unexpected API path: ${path}`);
      }
    );

    await userEvent.click(await screen.findByRole('button', { name: '添加分类' }));
    await userEvent.type(screen.getByRole('textbox', { name: '分类名称' }), 'ＤｅｖＯｐｓ');
    expect(screen.getByText('已存在同名分类，提交后将直接使用。')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '使用已有分类' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '添加分类 · 客户端' })).toBeNull());
    expect(mutationPaths).toEqual(['/api/reports/report-34/items']);

    await userEvent.click(screen.getByRole('button', { name: '添加分类' }));
    await userEvent.type(screen.getByRole('textbox', { name: '分类名称' }), '历史分类');
    expect(screen.queryByRole('option', { name: '历史分类' })).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('该分类已停用，请选择其他分类或使用新名称');
    expect((screen.getByRole('button', { name: '使用已有分类' }) as HTMLButtonElement).disabled).toBe(true);
    expect(mutationPaths).toEqual(['/api/reports/report-34/items']);
  });

  it('keeps the picker open on failure and still creates a genuinely new category', async () => {
    const requests: Array<{ path: string; body?: Record<string, unknown> }> = [];
    renderCategoryPickerReport(
      [
        { id: 'category-devops', name: 'DevOps', position: 0, archivedAt: null },
        { id: 'category-operations', name: '运维', position: 1, archivedAt: null }
      ],
      (path, init) => {
        requests.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (path === '/api/reports/report-34/items') return Promise.reject(new Error('分类添加失败，请重试'));
        if (path === '/api/reports/report-34/categories')
          return Promise.resolve({ category: { id: 'category-new' }, item: { id: 'item-new' } });
        throw new Error(`Unexpected API path: ${path}`);
      }
    );

    await userEvent.click(await screen.findByRole('button', { name: '添加分类' }));
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: '选择已有分类' }),
      'category-operations'
    );
    await userEvent.click(screen.getByRole('button', { name: '使用分类' }));
    expect((await within(screen.getByRole('dialog')).findByRole('alert')).textContent).toContain(
      '分类添加失败，请重试'
    );
    expect(screen.getByRole('dialog', { name: '添加分类 · 客户端' })).toBeTruthy();
    expect((screen.getByRole('combobox', { name: '选择已有分类' }) as HTMLSelectElement).value).toBe(
      'category-operations'
    );

    await userEvent.type(screen.getByRole('textbox', { name: '分类名称' }), '客户支持');
    await userEvent.click(screen.getByRole('button', { name: '创建并使用' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '添加分类 · 客户端' })).toBeNull());
    expect(requests.at(-1)).toEqual({
      path: '/api/reports/report-34/categories',
      body: { name: '客户支持', projectId: 'project-1', type: 'completed' }
    });
  });

  it('disables new tag choices at the per-item limit but still allows removal', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } }
    });
    const tags = Array.from({ length: 21 }, (_, index) => ({
      id: `tag-${index + 1}`,
      name: `标签 ${index + 1}`,
      color: '#78909C'
    }));
    client.setQueryData(['tags'], { tags });
    const onChange = vi.fn();
    render(
      queryWrapper(client, <TagField value={tags.slice(0, 20).map((tag) => tag.id)} onChange={onChange} />)
    );

    expect(screen.getByText('每条周报最多选择 20 个标签')).toBeTruthy();
    expect((screen.getByRole('button', { name: '标签 21' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /新标签/ }) as HTMLButtonElement).disabled).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: '标签 1' }));
    expect(onChange).toHaveBeenCalledWith(tags.slice(1, 20).map((tag) => tag.id));
  });

  it('uses the latest selection when an asynchronous tag creation finishes', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } }
    });
    client.setQueryData(['tags'], { tags: [] });
    let finishCreation: ((value: unknown) => void) | undefined;
    mockedApi.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishCreation = resolve;
        }) as never
    );
    const onChange = vi.fn();
    const view = render(queryWrapper(client, <TagField value={[]} onChange={onChange} />));

    await userEvent.click(screen.getByRole('button', { name: /新标签/ }));
    await userEvent.type(screen.getByPlaceholderText('标签名称'), '新标签');
    await userEvent.click(screen.getByRole('button', { name: '创建' }));
    view.rerender(queryWrapper(client, <TagField value={['later-selection']} onChange={onChange} />));
    await act(async () => {
      finishCreation?.({ id: 'created-tag', name: '新标签', color: '#CF4F1C' });
    });

    expect(onChange).toHaveBeenCalledWith(['later-selection', 'created-tag']);
  });

  it('shows a configuration error instead of an unavailable development login', async () => {
    mockedApi.mockResolvedValue({
      devAuthEnabled: false,
      providers: [
        { provider: 'google', enabled: false },
        { provider: 'microsoft', enabled: false }
      ]
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(queryWrapper(client, <LoginPage />));

    expect(await screen.findByText('尚未配置可用的登录平台，请联系管理员完成身份平台配置。')).toBeTruthy();
    expect(screen.queryByRole('link', { name: '进入本地开发环境' })).toBeNull();
  });

  it('hides the tag filter row when the workspace has no tags', async () => {
    renderSearchPage([]);

    expect(await screen.findByPlaceholderText('搜索周报内容……')).toBeTruthy();
    expect(screen.queryByText('标签', { selector: '.search-tag-row > span' })).toBeNull();
  });

  it('shows selectable tag filters when the workspace has tags', async () => {
    renderSearchPage([{ id: 'tag-1', name: '客户沟通', color: '#CF4F1C' }]);

    const tag = await screen.findByRole('button', { name: '客户沟通' });
    expect(screen.getByText('标签', { selector: '.search-tag-row > span' })).toBeTruthy();
    await userEvent.click(tag);
    expect(tag.classList.contains('selected')).toBe(true);
  });

  it('links search results directly to their report item details', async () => {
    renderSearchPage(
      [],
      [
        {
          id: 'item-42',
          contentMd: '直接定位的条目',
          type: 'completed',
          projectId: null,
          occurredOn: null,
          weekYear: 2026,
          weekNumber: 34,
          weekStart: '2026-08-17',
          projectName: null,
          projectColor: null,
          tags: []
        }
      ]
    );

    const link = await screen.findByRole('link', { name: '打开 2026 年第 34 周' });
    expect(link.getAttribute('href')).toBe('/week/2026/34?item=item-42');
  });
});
