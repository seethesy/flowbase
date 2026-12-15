import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { MESSAGES_POLL_MS, onMessagePing, useMessagesConnected } from "../../app/liveUpdates";
import { queryClient } from "../../app/queryClient";
import { messagesApi } from "../../services/messages";

// The conversation list: the Messages page's left column and the
// sidebar badge read the same query. A ping on the person's own topic refetches
// it; without the topic it polls.
export const MESSAGES_LIST_KEY = ["messages", "list"] as const;
export const messagesKey = (conversationId: string) => ["messages", "conversation", conversationId] as const;

export function useConversationList() {
  const connected = useMessagesConnected();
  const list = useQuery(
    {
      queryKey: MESSAGES_LIST_KEY,
      queryFn: () => messagesApi.list(),
      refetchInterval: connected ? false : MESSAGES_POLL_MS,
      retry: false,
    },
    queryClient,
  );
  useEffect(
    () =>
      onMessagePing((conversationId) => {
        void queryClient.invalidateQueries({ queryKey: MESSAGES_LIST_KEY });
        void queryClient.invalidateQueries({ queryKey: messagesKey(conversationId) });
      }),
    [],
  );
  return list;
}

// The sidebar badge: unread messages across every conversation.
export function useUnreadMessages() {
  return useConversationList().data?.unreadTotal ?? 0;
}
