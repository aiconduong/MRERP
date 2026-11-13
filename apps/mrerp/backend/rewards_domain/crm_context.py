"""Read-only company ranking context; never a CRM business-access grant."""
from rest_framework.views import APIView
from rest_framework.response import Response
from drf_spectacular.utils import extend_schema, OpenApiTypes
from people_domain.crm_bridge import local_gate
from people_domain.access import get_actor_employee
from people_domain.views import require_capability
from people_domain.models import Employee, Team
from .capabilities import VIEW_REWARDS


class RewardsCRMContextView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        local_gate()
        actor = get_actor_employee(request.user)
        require_capability(request.user, VIEW_REWARDS)
        # Include historic references so moving/inactivating a Team never moves sales.
        teams = list(Team.objects.all())
        people = Employee.objects.all()
        return Response({
            'purpose': 'rewards_leaderboard', 'role': 'rewards_reader',
            'employee_uuid': str(actor.pk),
            'teams': [{'uuid': str(t.pk), 'name': t.name} for t in teams],
            'employees': [{'uuid': str(e.pk), 'code': e.employee_code, 'name': e.display_name, 'job_title': e.job_title, 'rank': e.rank,
                           'team_uuid': str(e.team_id) if e.team_id else None} for e in people],
        })
