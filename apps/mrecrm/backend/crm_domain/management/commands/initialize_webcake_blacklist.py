import json
from pathlib import Path
from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone
from crm_domain.webcake_blacklist import path, parse_numbers, atomic_write


class Command(BaseCommand):
    help='Operator-only first initialization from a reviewed private list; never replaces an existing config.'

    def add_arguments(self, parser):
        parser.add_argument('source')
        parser.add_argument('--reason', required=True)

    def handle(self, *args, **options):
        target=path()
        if target.exists(): raise CommandError('Blacklist already exists. Use the versioned management API.')
        source=json.loads(Path(options['source']).read_text(encoding='utf-8'))
        numbers,invalid,duplicates=parse_numbers(source['numbers'])
        if invalid or not numbers: raise CommandError('Source has invalid or empty data.')
        target.parent.mkdir(parents=True,exist_ok=True)
        now=timezone.now().isoformat()
        data={'version':1,'entries':[{'phone':n,'blocked':True,'reason':options['reason']} for n in numbers],
              'audit':[{'version':1,'actor':'local_operator','at':now,'reason':options['reason'],'count':len(numbers)}]}
        atomic_write(target,data)
        self.stdout.write(json.dumps({'version':1,'imported':len(numbers),'duplicate_input':duplicates,'invalid':0}))
