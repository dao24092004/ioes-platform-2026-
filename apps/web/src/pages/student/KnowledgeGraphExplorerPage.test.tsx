import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { KnowledgeGraphExplorerPage } from './KnowledgeGraphExplorerPage';
import { useAuthStore } from '@/app/store/authStore';
import { graphApi } from '@/services/api/knowledge-graph.api';

vi.mock('@/services/api/knowledge-graph.api', () => ({
  graphApi: {
    listTopics: vi.fn(),
    searchQuestions: vi.fn(),
    getSimilarQuestions: vi.fn(),
    getPracticePath: vi.fn(),
    getQuestion: vi.fn(),
  },
  flattenTopics: vi.fn((topics: any[]) => {
    const out: any[] = [];
    const walk = (list: any[]) => {
      for (const t of list) {
        out.push(t);
        if (t.subTopics?.length) walk(t.subTopics);
      }
    };
    walk(topics);
    return out;
  }),
}));

const mockGraphApi = vi.mocked(graphApi);

const renderPage = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <KnowledgeGraphExplorerPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
};

const TOPICS = [
  {
    id: 't-1',
    name: 'Lập trình Hướng đối tượng',
    slug: 'lap-trinh',
    path: 'Lập trình Hướng đối tượng',
    subTopics: [
      { id: 't-2', name: 'OOP căn bản', slug: 'oop', path: 'Lập trình Hướng đối tượng > OOP căn bản', subTopics: [] },
    ],
  },
];

const QUESTION = {
  id: 'q-1',
  questionText: 'What is polymorphism?',
  questionType: 'MULTIPLE_CHOICE' as const,
  difficulty: 'MEDIUM' as const,
  points: 5,
  topicId: 't-2',
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
};

describe('KnowledgeGraphExplorerPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ user: { id: 'u1', role: 'student' } as never });

    mockGraphApi.listTopics.mockResolvedValue(TOPICS as never);
    mockGraphApi.searchQuestions.mockResolvedValue({
      questions: [QUESTION],
      total: 1,
      page: 1,
      limit: 20,
      totalPages: 1,
      hasMore: false,
    } as never);
    mockGraphApi.getSimilarQuestions.mockResolvedValue([] as never);
    mockGraphApi.getPracticePath.mockResolvedValue(null as never);
  });

  it('should render the topic tree from the API', async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Lập trình Hướng đối tượng')).toBeInTheDocument();
    });
    expect(screen.getByText('OOP căn bản')).toBeInTheDocument();
  });

  it('should render the question list', async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('What is polymorphism?')).toBeInTheDocument();
    });
  });

  it('should show a placeholder until a question is selected', async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/Chọn một câu hỏi/)).toBeInTheDocument();
    });
    expect(mockGraphApi.getSimilarQuestions).not.toHaveBeenCalled();
  });

  it('should fetch similar questions when a question is selected', async () => {
    mockGraphApi.getSimilarQuestions.mockResolvedValue([
      { ...QUESTION, id: 'q-2', questionText: 'Câu hỏi liên quan' },
    ] as never);

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('What is polymorphism?')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('What is polymorphism?'));

    await waitFor(() => {
      expect(mockGraphApi.getSimilarQuestions).toHaveBeenCalledWith('q-1', 6);
    });
    expect(await screen.findByText('Câu hỏi liên quan')).toBeInTheDocument();
  });

  it('should request the practice path when a topic is selected', async () => {
    mockGraphApi.getPracticePath.mockResolvedValue({
      topicId: 't-1',
      topicName: 'Lập trình Hướng đối tượng',
      questions: [
        { id: 'q-3', questionText: 'Câu hỏi trong lộ trình', difficulty: 'EASY', order: 1 },
      ],
    } as never);

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Lập trình Hướng đối tượng')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Lập trình Hướng đối tượng'));

    await waitFor(() => {
      expect(mockGraphApi.getPracticePath).toHaveBeenCalledWith('t-1');
    });
    expect(await screen.findByText('Câu hỏi trong lộ trình')).toBeInTheDocument();
  });

  it('should not show management actions to a student', async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('What is polymorphism?')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('What is polymorphism?'));

    await waitFor(() => {
      expect(screen.getByText('Quan hệ tri thức')).toBeInTheDocument();
    });
    expect(screen.queryByText(/Mở trong quản lý ngân hàng câu hỏi/)).not.toBeInTheDocument();
  });

  it('should show management actions to an instructor', async () => {
    useAuthStore.setState({ user: { id: 'u2', role: 'instructor' } as never });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('What is polymorphism?')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('What is polymorphism?'));

    await waitFor(() => {
      expect(screen.getByText(/Mở trong quản lý ngân hàng câu hỏi/)).toBeInTheDocument();
    });
  });

  it('should filter the search by topic when a topic is selected', async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('OOP căn bản')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('OOP căn bản'));

    await waitFor(() => {
      expect(mockGraphApi.searchQuestions).toHaveBeenCalledWith(
        expect.objectContaining({ topicId: 't-2' })
      );
    });
  });
});
