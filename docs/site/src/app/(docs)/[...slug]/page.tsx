import { docMetadata, docParams, DocPage } from '@/components/Doc';

export const dynamicParams = false;
export const generateStaticParams = docParams;
export const generateMetadata = docMetadata;
export default DocPage;
