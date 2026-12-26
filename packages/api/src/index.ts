import { announcementRouter } from "./routers/announcement";
import { commentRouter } from "./routers/comment";
import { eventRouter } from "./routers/event";
import { groupRouter } from "./routers/group";
import { inviteRouter } from "./routers/invite";
import { manageRouter } from "./routers/manage";
import { notificationRouter } from "./routers/notification";
import { placeRouter } from "./routers/place";
import { pollRouter } from "./routers/poll";
import { postRouter } from "./routers/post";
import { reportRouter } from "./routers/report";
import { scheduleRouter } from "./routers/schedule";
import { tagRouter } from "./routers/tag";
import { uploadRouter } from "./routers/upload";
import { userRouter } from "./routers/user";
import { createCallerFactory, router } from "./trpc";

export const appRouter = router({
  user: userRouter,
  group: groupRouter,
  post: postRouter,
  comment: commentRouter,
  announcement: announcementRouter,
  event: eventRouter,
  schedule: scheduleRouter,
  poll: pollRouter,
  report: reportRouter,
  invite: inviteRouter,
  manage: manageRouter,
  notification: notificationRouter,
  upload: uploadRouter,
  place: placeRouter,
  tag: tagRouter,
});

export type AppRouter = typeof appRouter;
export const createCaller = createCallerFactory(appRouter);
export type { Context, Mailer, SessionUser } from "./trpc";
export type { Storage } from "./storage";
export { deleteRemovedPostPhotos } from "./lib/moderation";
export { deleteUnusedUploads } from "./lib/uploads";
export type { PostView } from "./lib/posts";
export type { UpcomingEvent } from "./lib/upcoming";
export type { EventView } from "./routers/event";
export type { PollView } from "./routers/poll";

/** An event's schedule by day, as the event page shows it. */
export type ScheduleView = import("@trpc/server").inferRouterOutputs<AppRouter>["schedule"]["list"];
