import { courseDomain } from "@nojv/application";

import { getCoursePermissionRole, type ActorContext } from "#lib/server/auth.js";

export async function listCourseMemberViews(
  actor: ActorContext,
  course: { id: string; archived: boolean },
  isManager: boolean,
) {
  const actorRole = await getCoursePermissionRole(course.id, actor);
  const writable = !course.archived;
  const viewer = { userId: actor.userId, role: actorRole };
  const members = await courseDomain.listMembersForCourse(course.id);
  const views = members
    .filter((member) => member.status === "active")
    .filter((member) => isManager || !member.isPending)
    .map((member) => {
      const canManage =
        writable && courseDomain.memberActionDenial(viewer, member, "manage") === null;
      return {
        membershipId: member.membershipId,
        userId: member.userId,
        name: member.name,
        username: member.username,
        image: member.image,
        email: isManager ? member.email : null,
        role: member.role,
        isPending: member.isPending,
        canRemove:
          writable && courseDomain.memberActionDenial(viewer, member, "remove") === null,
        canChangeRole: canManage,
        canCorrectUsername: member.isPending && canManage,
        joinedAt: member.joinedAt,
      };
    });
  return { actorRole, writable, members: views };
}
