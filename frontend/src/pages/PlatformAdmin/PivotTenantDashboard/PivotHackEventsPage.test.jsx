import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import PivotHackEventsPage from './PivotHackEventsPage';

const mockUseFetch = jest.fn();
const mockAuthenticatedRequest = jest.fn();
const mockAddNotification = jest.fn();
const mockRefetch = jest.fn();

jest.mock('../../../hooks/useFetch', () => ({
  useFetch: (...args) => mockUseFetch(...args),
  authenticatedRequest: (...args) => mockAuthenticatedRequest(...args),
}));

jest.mock('../../../NotificationContext', () => ({
  useNotification: () => ({ addNotification: mockAddNotification }),
}));

const TEAM = {
  id: 't_owls',
  code: 'K7QX',
  name: 'Night Owls',
  tagline: null,
  bio: null,
  location: null,
  members: [{ id: 'm_1', name: 'Ada', role: null, url: null, checkedIn: true }],
  links: [],
  tools: [],
  video: null,
  published: false,
  order: 0,
  votes: 3,
  source: 'clip',
  openReports: 1,
  membersAt: '2026-12-20T01:00:00.000Z',
};

const DETAIL = {
  event: {
    eventId: 'night-hack',
    status: 'open',
    definition: { title: 'Night Hack', links: [], brand: { colors: {} }, features: {}, voting: { open: true }, submit: { mode: 'demo', message: 'demo preview' } },
    announcement: null,
    schedule: [],
  },
  teams: [TEAM],
  reports: [{ id: 'r1', teamId: 't_owls', teamName: 'Night Owls', reason: 'not their demo', createdAt: '2026-12-20T03:00:00.000Z' }],
  totals: { teams: 1, published: 0, votes: 3, voters: 3, openReports: 1 },
};

const ok = (data) => ({ data: { success: true, data } });

beforeEach(() => {
  jest.clearAllMocks();
  mockUseFetch.mockReturnValue({ data: { success: true, data: { events: [] } }, loading: false, refetch: mockRefetch });
});

describe('PivotHackEventsPage', () => {
  it('creates an event from a pasted definition', async () => {
    mockAuthenticatedRequest.mockResolvedValue(ok({ ...DETAIL, teams: [], reports: [], totals: { teams: 0, published: 0, votes: 0, voters: 0, openReports: 0 } }));
    render(<PivotHackEventsPage tenants={[{ tenantKey: 'sf' }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'New event' }));

    fireEvent.click(screen.getByRole('button', { name: 'Create event' }));
    expect(await screen.findByText(/Give the event an id/)).toBeInTheDocument();
    expect(mockAuthenticatedRequest).not.toHaveBeenCalled();

    fireEvent.change(screen.getByPlaceholderText(/"eventId": "night-hack"/), {
      target: { value: JSON.stringify({ eventId: 'night-hack', status: 'open', event: { title: 'Night Hack', host: 'Founders, Inc.' } }) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Fill the form' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create event' }));

    await waitFor(() => expect(mockAuthenticatedRequest).toHaveBeenCalledTimes(1));
    const [url, options] = mockAuthenticatedRequest.mock.calls[0];
    expect(url).toBe('/admin/pivot/hack-events/night-hack');
    expect(options.method).toBe('PUT');
    expect(options.data).toMatchObject({ create: true, status: 'open', event: { title: 'Night Hack', host: 'Founders, Inc.' } });
    expect(await screen.findByText('https://justgo.lol/clip/sf?hack=night-hack')).toBeInTheDocument();
    expect(mockRefetch).toHaveBeenCalled();
  });

  it('lists teams with codes and votes, and resolves a report', async () => {
    mockUseFetch.mockReturnValue({
      data: { success: true, data: { events: [{ eventId: 'night-hack', title: 'Night Hack', status: 'open', teams: 1, published: 0, votes: 3, openReports: 1 }] } },
      loading: false,
      refetch: mockRefetch,
    });
    mockAuthenticatedRequest.mockResolvedValue(ok(DETAIL));
    render(<PivotHackEventsPage tenants={[]} />);
    fireEvent.click(screen.getByText('Night Hack'));

    expect(await screen.findByText(/code K7QX · 1 member · 3 votes/)).toBeInTheDocument();
    expect(screen.getByText('Checked in · needs video')).toBeInTheDocument();
    expect(screen.getByText(/1 teams · 0 published · 3 votes from 3 phones/)).toBeInTheDocument();
    // No video, no publishing.
    expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();

    mockAuthenticatedRequest.mockResolvedValueOnce(ok({ resolved: 'r1' })).mockResolvedValueOnce(ok({ ...DETAIL, reports: [] }));
    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(mockAuthenticatedRequest).toHaveBeenCalledWith('/admin/pivot/hack-events/night-hack/reports/r1/resolve', { method: 'POST' }));
    expect(await screen.findByText('No open reports.')).toBeInTheDocument();
  });

  it('flips the phase and the team on stage straight away, keeping unsaved edits', async () => {
    mockUseFetch.mockReturnValue({
      data: { success: true, data: { events: [{ eventId: 'night-hack', title: 'Night Hack', status: 'open', teams: 1, published: 1, votes: 3, openReports: 0 }] } },
      loading: false,
      refetch: mockRefetch,
    });
    const published = { ...TEAM, published: true, video: { url: 'https://cdn.example/v.mp4' } };
    const detail = { ...DETAIL, teams: [published] };
    mockAuthenticatedRequest.mockResolvedValue(ok(detail));
    render(<PivotHackEventsPage tenants={[]} />);
    fireEvent.click(screen.getByText('Night Hack'));

    const phase = await screen.findByLabelText(/^Phase/);
    expect(phase.value).toBe('');
    expect(screen.getByText(/works the phase out from the start/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: 'Night Hack 2' } });

    const withPhase = (definition) => ok({ ...detail, event: { ...detail.event, definition: { ...detail.event.definition, ...definition } } });
    mockAuthenticatedRequest.mockResolvedValueOnce(withPhase({ phase: 'demos' }));
    fireEvent.change(phase, { target: { value: 'demos' } });
    await waitFor(() => expect(mockAuthenticatedRequest).toHaveBeenCalledWith('/admin/pivot/hack-events/night-hack/live', { method: 'PUT', data: { phase: 'demos' } }));
    await waitFor(() => expect(screen.getByLabelText(/^Phase/).value).toBe('demos'));
    expect(screen.getByText(/Teams are demoing on stage/)).toBeInTheDocument();

    mockAuthenticatedRequest.mockResolvedValueOnce(withPhase({ phase: 'demos', onStageTeamId: 't_owls' }));
    fireEvent.change(screen.getByLabelText(/^On stage now/), { target: { value: 't_owls' } });
    await waitFor(() => expect(mockAuthenticatedRequest).toHaveBeenCalledWith('/admin/pivot/hack-events/night-hack/live', { method: 'PUT', data: { onStageTeamId: 't_owls' } }));
    await waitFor(() => expect(screen.getByLabelText(/^On stage now/).value).toBe('t_owls'));
    // The title edit is still there and still unsaved.
    expect(screen.getByLabelText(/^Title/).value).toBe('Night Hack 2');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

    // Awards and the intro go with the event save.
    fireEvent.click(screen.getByRole('button', { name: 'Add an award' }));
    fireEvent.change(screen.getByLabelText('Team'), { target: { value: 't_owls' } });
    fireEvent.click(screen.getByLabelText('Show a poster intro'));
    fireEvent.change(screen.getByLabelText(/^Intro title/), { target: { value: 'night hack' } });
    mockAuthenticatedRequest.mockResolvedValueOnce(ok(detail));
    fireEvent.click(screen.getByRole('button', { name: 'Save event' }));
    await waitFor(() => expect(mockAuthenticatedRequest).toHaveBeenCalledWith('/admin/pivot/hack-events/night-hack', expect.objectContaining({ method: 'PUT' })));
    const [, options] = mockAuthenticatedRequest.mock.calls.find(([path, opts]) => path === '/admin/pivot/hack-events/night-hack' && opts?.method === 'PUT');
    expect(options.data.event).toMatchObject({ title: 'Night Hack 2', phase: 'demos', onStageTeamId: 't_owls', intro: { layout: 'poster', title: 'night hack' } });
    expect(options.data.awards).toEqual([{ teamId: 't_owls', place: 1, title: null }]);
    await waitFor(() => expect(mockAddNotification).toHaveBeenCalledWith(expect.objectContaining({ title: 'Saved' })));
  });

  it('saves a team card with the members it read, and keeps edits when someone joined meanwhile', async () => {
    mockUseFetch.mockReturnValue({
      data: { success: true, data: { events: [{ eventId: 'night-hack', title: 'Night Hack', status: 'open', teams: 1, published: 0, votes: 3, openReports: 0 }] } },
      loading: false,
      refetch: mockRefetch,
    });
    mockAuthenticatedRequest.mockResolvedValue(ok(DETAIL));
    render(<PivotHackEventsPage tenants={[]} />);
    fireEvent.click(screen.getByText('Night Hack'));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const editorFor = () => screen.getByRole('group', { name: 'Edit Night Owls' });
    fireEvent.change(within(editorFor()).getByLabelText(/^Tagline/), { target: { value: 'we ship at night' } });

    const joined = { ...TEAM, members: [...TEAM.members, { id: 'm_2', name: 'Bea', role: null, url: null, checkedIn: true }], membersAt: '2026-12-20T02:00:00.000Z' };
    mockAuthenticatedRequest
      .mockResolvedValueOnce({ data: { success: false, code: 'HACK_TEAM_CHANGED', message: 'changed' } })
      .mockResolvedValueOnce(ok({ ...DETAIL, teams: [joined] }));
    fireEvent.click(screen.getByRole('button', { name: 'Save team' }));
    expect(await screen.findByText(/Members are reloaded/)).toBeInTheDocument();
    const [url, options] = mockAuthenticatedRequest.mock.calls.find(([path, opts]) => path.endsWith('/teams/t_owls') && opts?.method === 'PUT');
    expect(url).toBe('/admin/pivot/hack-events/night-hack/teams/t_owls');
    expect(options.data).toMatchObject({ tagline: 'we ship at night', membersAt: TEAM.membersAt, members: [{ id: 'm_1', name: 'Ada' }] });

    const editor = editorFor();
    expect(within(editor).getAllByLabelText('Member name').map((input) => input.value)).toEqual(['Ada', 'Bea']);
    expect(within(editor).getByLabelText(/^Tagline/).value).toBe('we ship at night');

    mockAuthenticatedRequest.mockResolvedValueOnce(ok({ team: { ...joined, tagline: 'we ship at night' } })).mockResolvedValue(ok({ ...DETAIL, teams: [joined] }));
    fireEvent.click(within(editor).getByRole('button', { name: 'Save team' }));
    await waitFor(() => expect(mockAddNotification).toHaveBeenCalledWith(expect.objectContaining({ title: 'Team saved' })));
    const lastPut = mockAuthenticatedRequest.mock.calls.filter(([path, opts]) => path.endsWith('/teams/t_owls') && opts?.method === 'PUT').pop();
    expect(lastPut[1].data).toMatchObject({ membersAt: joined.membersAt, members: [{ id: 'm_1' }, { id: 'm_2' }] });
  });
});
