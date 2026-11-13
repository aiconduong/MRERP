import json
from pathlib import Path
from django.conf import settings
from django.contrib.auth.models import Group, Permission
from django.core.management.base import BaseCommand, CommandError
from people_domain.models import Employee, Team, TeamLeadership, CRMAccessGrant
from people_domain.capabilities import CEO_GROUP, HR_GROUP, LEADER_GROUP, STAFF_GROUP
from people_domain.management.commands.seed_demo import GROUP_PERMISSIONS
from identity_domain.accounts import operate


class Command(BaseCommand):
    help='Initialize synthetic OIDC pilot accounts only; never reset existing credentials.'

    def handle(self,*args,**options):
        if settings.IDENTITY_MODE!='oidc' or settings.APP_ENV not in {'development','test'} or settings.DATABASES['default']['NAME']!='mrerp_identity_pilot':
            raise CommandError('Refusing to seed outside isolated Identity pilot database.')
        credentials_path=Path('/run/pilot/credentials.json')
        credentials_path.parent.mkdir(parents=True,exist_ok=True)
        credentials=json.loads(credentials_path.read_text()) if credentials_path.exists() else {}
        for name,codes in GROUP_PERMISSIONS.items():
            group,_=Group.objects.get_or_create(name=name)
            group.permissions.set(Permission.objects.filter(codename__in=codes))
        alpha,_=Team.objects.get_or_create(code='PILOT-A',defaults={'name':'Pilot Alpha'})
        beta,_=Team.objects.get_or_create(code='PILOT-B',defaults={'name':'Pilot Beta'})
        specs=[('ceo.pilot','Nguyễn Hoàng Minh',CEO_GROUP,None,'ceo'),('hr.pilot','Trần Thu Trang',HR_GROUP,None,'staff'),('leader.pilot','Lê Quốc Huy',LEADER_GROUP,alpha,'leader'),('staff.pilot','Nguyễn Minh Anh',STAFF_GROUP,alpha,'staff'),('other.pilot','Phạm Ngọc Mai',STAFF_GROUP,beta,'staff'),('locked.pilot','Hoàng Đức Long',STAFF_GROUP,alpha,'staff'),('ended.pilot','Trần Hải Yến',STAFF_GROUP,beta,'staff')]
        specs += [(f'test{i:02}.pilot',name,STAFF_GROUP,alpha,'staff') for i,name in enumerate(['Đỗ Thanh Tùng','Nguyễn Bảo Ngọc','Lê Thảo Vy','Trần Quang Khải'],1)]
        for i,(username,name,group,team,rank) in enumerate(specs,1):
            employee,created=Employee.objects.get_or_create(employee_code=f'PILOT-{i:03}',defaults={'display_name':name,'team':team,'rank':rank,'employment_status':'official'})
            if not employee.identity_user_id or employee.identity_user.identitylink.sync_state != 'ready':
                employee,password=operate(actor=None,employee=employee,action='provision',username=username)
                employee.identity_user.groups.set([Group.objects.get(name=group)])
                credentials[username]=password
                credentials_path.write_text(json.dumps(credentials,ensure_ascii=False,indent=2))
                if username in {'locked.pilot','ended.pilot'}:
                    operate(actor=None,employee=employee,action='lock')
                    if username=='ended.pilot':
                        employee.employment_status='terminated'
                        employee.save(update_fields=['employment_status'])
            if rank=='leader': TeamLeadership.objects.get_or_create(team=alpha,leader=employee)
            if rank=='ceo': CRMAccessGrant.objects.get_or_create(employee=employee,defaults={'role':'ceo'})
        Employee.objects.get_or_create(employee_code='PILOT-NOACCOUNT',defaults={'display_name':'Đỗ Quang Hưng','team':alpha,'employment_status':'probation'})
        Employee.objects.get_or_create(employee_code='PILOT-NOACCOUNT-02',defaults={'display_name':'Nguyễn Hải Nam','team':beta,'employment_status':'probation'})
        self.stdout.write('Pilot synthetic accounts ready. Existing passwords were not reset.')
