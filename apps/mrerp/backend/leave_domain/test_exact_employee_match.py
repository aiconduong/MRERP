from types import SimpleNamespace
from django.test import SimpleTestCase
from .actual_attendance import exact_employee_matches

class ExactEmployeeMatchTests(SimpleTestCase):
    def test_exact_code_and_accented_name_with_spacing_and_case(self):
        p=SimpleNamespace(pk='person',employee_code='MRE067',display_name='Mai Thị Linh Chi')
        rows=[{'code':'mre 067','name':'  MAI  THỊ LINH CHI '}]
        self.assertEqual(exact_employee_matches(rows,[p],{}),{'mre 067':'person'})

    def test_mismatch_numeric_code_and_duplicate_sources_remain_unmatched(self):
        p=SimpleNamespace(pk='person',employee_code='MRE067',display_name='Mai Thị Linh Chi')
        for rows in ([{'code':'MRE067','name':'Mai Thi Linh Chi'}],
                     [{'code':'067','name':p.display_name}],
                     [{'code':'MRE067','name':p.display_name},{'code':'mre 067','name':p.display_name}]):
            self.assertEqual(exact_employee_matches(rows,[p],{}),{})

    def test_preserve_hr_links_and_do_not_reuse_person(self):
        p=SimpleNamespace(pk='person',employee_code='MRE067',display_name='Mai Thị Linh Chi')
        rows=[{'code':'MRE067','name':p.display_name}]
        self.assertEqual(exact_employee_matches(rows,[p],{'other':'person'}),{'other':'person'})
        self.assertEqual(exact_employee_matches(rows,[p],{'MRE067':'manual'}),{'MRE067':'manual'})
        self.assertEqual(exact_employee_matches(rows,[p,p],{}),{})
