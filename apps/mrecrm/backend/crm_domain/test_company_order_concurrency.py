from .test_concurrency import PostgreSQLConcurrencyTests
from .test_company_orders import source_row, upload
from .company_orders import preview_company, commit_company
from .models import Order, CompanyOrderSource


class CompanyConcurrencyTests(PostgreSQLConcurrencyTests):
    def test_company_overlapping_previews(self):
        a=preview_company(upload([source_row()]),'Asia/Ho_Chi_Minh',{},self.ctx)
        b=preview_company(upload([source_row(2)]),'Asia/Ho_Chi_Minh',{},self.ctx)
        results=self.race([lambda:commit_company(a['uuid'],1,self.ctx),lambda:commit_company(b['uuid'],1,self.ctx)])
        self.assertCountEqual(results,['ok','conflict'])
        self.assertEqual(Order.objects.count(),1)
        self.assertEqual(CompanyOrderSource.objects.count(),1)

    def test_company_same_batch_retry(self):
        a=preview_company(upload([source_row()]),'Asia/Ho_Chi_Minh',{},self.ctx)
        results=self.race([lambda:commit_company(a['uuid'],1,self.ctx),lambda:commit_company(a['uuid'],1,self.ctx)])
        self.assertEqual(results,['ok','ok']);self.assertEqual(Order.objects.count(),1)
